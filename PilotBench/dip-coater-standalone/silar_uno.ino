/*
  SILAR UNO 1.1 - dip coater controller for Arduino Uno + CNC shield V3 (replaces GRBL)

  The whole SILAR program is stored on the Arduino and runs without a computer.
  It understands the few GRBL commands that the PilotBench Dip Coater page uses, and it
  keeps its settings in the same place and format as GRBL 1.1, so your steps per unit,
  speeds and zero are taken over, and you can go back to GRBL at any time.

  Tray = X driver, lift = Z driver.
  Tray switch -> X limit (D9), lift switch -> Z limit (D11, the header marked Z).
  Optional push buttons to GND: A0 = STOP, A1 = pause, A2 = resume.
*/
#include <avr/interrupt.h>
#include <avr/eeprom.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define X 0
#define Y 1
#define Z 2
const uint8_t STEP_BIT[3] = {2, 3, 4}, DIR_BIT[3] = {5, 6, 7};      // PORTD
#define ENABLE_BIT 0                                                  // PORTB, D8
#define XLIM 1                                                        // PORTB, D9
#define ZLIM 3                                                        // PORTB, D11

// ---------------------------------------------------------------- settings (same layout as GRBL 1.1)
typedef struct {
  float steps[3], rate[3], accel[3], travel[3];                       // accel per min^2, travel negative (as GRBL)
  uint8_t pulse, stepInv, dirInv, idleLock, report;
  float junction, arc, rpmMax, rpmMin;
  uint8_t flags, homeDir;
  float homeFeed, homeSeek;
  uint16_t debounce;
  float pulloff;
} Settings;
Settings S;
#define F_INV_EN 0x04
#define F_HARD   0x08
#define F_HOME   0x10
#define F_SOFT   0x20
#define F_INVLIM 0x40
float g54[3];
#define EE_SET 1
#define EE_G54 512
#define EE_RING 617            // 7 records of 3 bytes: where the run is
#define EE_PROG 640            // program, 29 numbers + checksum

// ---------------------------------------------------------------- program numbers ($P0 ... $P28)
enum { P_CYCLES, P_ORDER, P_IN1, P_IN2, P_IN3, P_OUT1, P_OUT2, P_OUT3, P_WAIT, P_X1, P_X2, P_X3, P_ZU, P_ZD,
       P_XF, P_ZF, P_ZFD, P_RINSE, P_RS, P_RN, P_RF, P_TAKE, NP = 29 };
float P[NP];
bool progOk = false;

enum { IDLE, RUN, HOLD, JOG, HOMING, ALARM };
volatile uint8_t state = IDLE;
bool homed = false, running = false;
uint16_t rc = 0; uint8_t rk = 0, rph = 0; uint32_t dwellLeft = 0;     // cycle, step in the order, phase
uint16_t stopC = 0; uint8_t stopK = 0;                                // unfinished run found after a restart

// realtime flags, set by the serial interrupt or the buttons
volatile bool rtStatus, rtHold, rtResume, rtStop, rtJogCancel, rtPauseLift;
bool pauseLift = false, takePause = false, soak = false;

void stopNow();
void report();
void alarm(uint8_t n);
void lines();

// ---------------------------------------------------------------- serial port
#define RXN 256
volatile char rx[RXN]; volatile uint8_t rxh = 0, rxt = 0;
volatile char tx[128]; volatile uint8_t txh = 0, txt = 0;
ISR(USART_RX_vect) {
  uint8_t c = UDR0;
  switch (c) {
    case '?': rtStatus = true; return;
    case '!': rtHold = true; return;
    case '~': rtResume = true; return;
    case 0x18: rtStop = true; stopNow(); return;
    case 0x85: rtJogCancel = true; return;
    case 0xA5: rtPauseLift = true; return;
  }
  if (c > 126 || c == '\r') return;
  uint8_t n = rxh + 1; if (n != rxt) { rx[rxh] = c; rxh = n; }
}
ISR(USART_UDRE_vect) { if (txh == txt) UCSR0B &= ~_BV(UDRIE0); else { UDR0 = tx[txt]; txt = (txt + 1) & 127; } }
void pc(char c) { uint8_t n = (txh + 1) & 127; while (n == txt); tx[txh] = c; txh = n; UCSR0B |= _BV(UDRIE0); }
void ps(const char *s) { while (*s) pc(*s++); }
void pf(const __FlashStringHelper *f) { PGM_P p = (PGM_P)f; char c; while ((c = pgm_read_byte(p++))) pc(c); }
void pu(uint32_t v) { char b[12]; ultoa(v, b, 10); ps(b); }
void pfl(float v, uint8_t d = 3) { char b[18]; dtostrf(v, 1, d, b); ps(b); }
void nl() { pc('\r'); pc('\n'); }

// ---------------------------------------------------------------- motion: one motor at a time, trapezoid speed
volatile int32_t pos[3];                       // steps, machine position
volatile uint32_t left = 0;                    // steps still to do
volatile bool moving = false, decel = false, holdReq = false;
volatile uint8_t ax, watch = 0; volatile bool hit = false;
volatile int8_t sgn;
volatile uint32_t ivl; volatile uint8_t chunks;
uint32_t v8, vt8, v08, a8, acc2;               // speed in steps/s * 256
bool pinHigh(uint8_t b) { return PINB & _BV(b); }
bool trig(uint8_t a) { if (a == Y) a = X; bool h = pinHigh(a == X ? XLIM : ZLIM); return (S.flags & F_INVLIM) ? h : !h; }
void motors(bool on) { bool lvl = !on; if (S.flags & F_INV_EN) lvl = !lvl; if (lvl) PORTB |= _BV(ENABLE_BIT); else PORTB &= ~_BV(ENABLE_BIT); }
void stopNow() { TIMSK1 = 0; moving = false; left = 0; holdReq = false; }

void setInterval1(uint32_t v) { uint32_t i = 512000000UL / v; if (i < 60) i = 60; ivl = i; }
ISR(TIMER1_COMPA_vect) {
  if (chunks) { chunks--; OCR1A += 32768U; return; }
  uint8_t b = _BV(STEP_BIT[ax]);
  if (watch) { bool h = PINB & watch; if (!(S.flags & F_INVLIM)) h = !h; if (h) { hit = true; stopNow(); return; } }
  PORTD ^= b;
  pos[ax] += sgn;
  uint32_t i = ivl;
  if (i > 65000UL) { chunks = i / 32768UL - 1; i = i - (uint32_t)chunks * 32768UL; }
  OCR1A += (uint16_t)i;
  PORTD ^= b;
  if (--left == 0) { TIMSK1 = 0; moving = false; }
}
ISR(TIMER2_COMPA_vect, ISR_NOBLOCK) {          // every ms: new speed
  static bool busy = false;
  if (!moving || busy) return;
  busy = true;
  uint32_t v = v8 >> 8, l; cli(); l = left; sei();
  if (!decel && l <= v * v / acc2 + 1) decel = true;
  if (decel || holdReq) {
    if (v8 > v08 + a8) v8 -= a8;
    else { v8 = v08; if (holdReq) { cli(); TIMSK1 = 0; moving = false; sei(); } }
  } else if (v8 < vt8) { v8 += a8; if (v8 > vt8) v8 = vt8; }
  uint32_t i = 512000000UL / v8; if (i < 60) i = 60;
  cli(); ivl = i; sei();
  busy = false;
}
void kick() {                                  // start or continue with the stored rest
  decel = false; holdReq = false; v8 = v08; setInterval1(v8); chunks = 0;
  cli(); moving = true; OCR1A = TCNT1 + 200; TIFR1 = _BV(OCF1A); TIMSK1 = _BV(OCIE1A); sei();
}
void startMove(uint8_t a, int32_t steps, float feed, uint8_t watchMask = 0) {
  if (!steps) return;
  motors(true);
  if (feed > S.rate[a]) feed = S.rate[a];
  float v = feed / 60.0 * S.steps[a], ac = S.accel[a] / 3600 * S.steps[a];
  v = constrain(v, 1, 20000);
  if (ac < 50) ac = 50;
  vt8 = v * 256.0; a8 = ac * 0.256 + 1; acc2 = 2 * ac;
  float s = sqrt(2 * ac); v08 = s * 256.0; if (v08 > vt8) v08 = vt8;
  ax = a; sgn = steps < 0 ? -1 : 1; left = labs(steps); watch = watchMask; hit = false;
  bool d = steps < 0; if (S.dirInv & _BV(a)) d = !d;                  // same sense as GRBL
  if (d) PORTD |= _BV(DIR_BIT[a]); else PORTD &= ~_BV(DIR_BIT[a]);
  delayMicroseconds(20);
  kick();
}
float mpos(uint8_t a) { int32_t p; cli(); p = pos[a]; sei(); return p / S.steps[a]; }
float wpos(uint8_t a) { return mpos(a) - g54[a]; }

// ---------------------------------------------------------------- EEPROM
uint8_t sumOf(const uint8_t *b, uint8_t n) { uint8_t c = 0; while (n--) { c = (c != 0); c += *b++; } return c; }   // as GRBL does it
void eeWrite(uint16_t a, const void *s, uint8_t n) { eeprom_update_block(s, (void *)a, n); eeprom_update_byte((uint8_t *)(a + n), sumOf((const uint8_t *)s, n)); }
bool eeRead(uint16_t a, void *s, uint8_t n) { eeprom_read_block(s, (void *)a, n); return sumOf((uint8_t *)s, n) == eeprom_read_byte((uint8_t *)(a + n)); }
void saveSettings() { eeprom_update_byte((uint8_t *)0, 10); eeWrite(EE_SET, &S, sizeof S); }
void defaults() {
  memset(&S, 0, sizeof S);
  for (uint8_t i = 0; i < 3; i++) { S.steps[i] = 250; S.rate[i] = 500; S.accel[i] = 36000; S.travel[i] = -200; }
  S.pulse = 10; S.idleLock = 25; S.report = 1; S.junction = 0.01; S.arc = 0.002; S.rpmMax = 1000;
  S.homeFeed = 25; S.homeSeek = 500; S.debounce = 250; S.pulloff = 1;
}
// Progress: written once per bath step, spread over 7 places so that the memory lasts for thousands of runs.
uint16_t lastRec = 0; uint8_t slot = 0;
void ringClear() { for (uint8_t i = 0; i < 21; i++) eeprom_update_byte((uint8_t *)(EE_RING + i), 0); lastRec = 0; }
void ringSave(uint16_t c, uint8_t k) {
  uint16_t r = ((c << 2) | k) + 1; if (r == lastRec) return; lastRec = r; slot = (slot + 1) % 7; uint16_t a = EE_RING + slot * 3;
  eeprom_update_byte((uint8_t *)(a + 2), 0); eeprom_update_word((uint16_t *)a, r); eeprom_update_byte((uint8_t *)(a + 2), (uint8_t)(r ^ (r >> 8) ^ 0x5A) | 1);
}
void ringLoad() {
  uint16_t m = 0;
  for (uint8_t i = 0; i < 7; i++) { uint16_t a = EE_RING + i * 3, r = eeprom_read_word((uint16_t *)a); if (eeprom_read_byte((uint8_t *)(a + 2)) == ((uint8_t)(r ^ (r >> 8) ^ 0x5A) | 1) && r > m && r <= 40004U) { m = r; slot = i; } }
  if (m) { stopC = (m - 1) >> 2; stopK = (m - 1) & 3; if (!stopC) stopC = 0; }
}

// ---------------------------------------------------------------- reports
void report() {
  pc('<');
  switch (state) { case IDLE: pf(F("Idle")); break; case RUN: pf(soak ? F("Idle") : F("Run")); break;   // GRBL also reports Idle during G4
    case JOG: pf(F("Jog")); break; case HOMING: pf(F("Home")); break; case ALARM: pf(F("Alarm")); break; case HOLD: pf(moving ? F("Hold:1") : F("Hold:0")); }
  pf(F("|MPos:")); for (uint8_t i = 0; i < 3; i++) { if (i) pc(','); pfl(mpos(i)); }
  pf(F("|FS:0,0"));
  bool tx_ = trig(X), tz = trig(Z); if (tx_ || tz) { pf(F("|Pn:")); if (tx_) { pc('X'); pc('Y'); } if (tz) pc('Z'); }
  pf(F("|WCO:")); for (uint8_t i = 0; i < 3; i++) { if (i) pc(','); pfl(g54[i]); }
  if (running) { pf(F("|SR:")); pu(rc); pc(','); pu(rk); pc(','); pu(rph); pc(','); pu((dwellLeft + 999) / 1000); pc(','); pc(takePause ? '2' : pauseLift ? '1' : '0'); }
  pc('>'); nl();
}
void banner() {
  nl(); pf(F("Grbl 1.1s ['$' for help] SILAR UNO 1.1")); nl();
  if (state == ALARM) { pf(F("[MSG:'$H'|'$X' to unlock]")); nl(); }
  if (stopC) { pf(F("[SILAR:UNFINISHED ")); pu(stopC); pc(','); pu(stopK); pc(']'); nl(); }
}
void alarm(uint8_t n) { state = ALARM; pf(F("ALARM:")); pu(n); nl(); }

// ---------------------------------------------------------------- waiting. Returns false when stopped.
uint8_t back = IDLE;                            // state before a pause
void buttons() {
  static uint8_t cnt[3]; static uint32_t t0;
  if (millis() == t0) return;
  t0 = millis();
  for (uint8_t i = 0; i < 3; i++) { if (PINC & _BV(i)) cnt[i] = 0; else if (cnt[i] < 30 && ++cnt[i] == 30) { if (i == 0) { rtStop = true; cli(); stopNow(); sei(); } else if (i == 1) rtHold = true; else rtResume = true; } }
}
bool service() {
  buttons();
  if (rtStop) return false;
  if (rtStatus) { rtStatus = false; report(); }
  if (rtPauseLift) { rtPauseLift = false; if (running) pauseLift = !pauseLift; }
  if (rtHold) { rtHold = false; if (state == RUN || state == JOG) { back = state; state = HOLD; if (moving) holdReq = true; } }
  if (rtResume) { rtResume = false; if (state == HOLD && !moving) { state = back; takePause = false; if (left) kick(); } }
  if (running) lines();
  return true;
}
bool waitMove() { while (moving || left || state == HOLD) { if (!service()) return false; if (rtJogCancel && state == JOG) { rtJogCancel = false; if (moving) { holdReq = true; while (moving) if (!service()) return false; } left = 0; } } return true; }
bool waitMs(uint32_t ms) {
  uint32_t last = millis(); dwellLeft = ms;
  while (dwellLeft || state == HOLD) { if (!service()) return false; uint32_t n = millis(), d = n - last; last = n; if (state != HOLD) dwellLeft = d >= dwellLeft ? 0 : dwellLeft - d; }
  return true;
}
bool pauseHere() { back = RUN; state = HOLD; while (state == HOLD) if (!service()) return false; return true; }
bool goTo(uint8_t a, float w, float feed) { int32_t t = lround((w + g54[a]) * S.steps[a]), p; cli(); p = pos[a]; sei(); startMove(a, t - p, feed); return waitMove(); }

// ---------------------------------------------------------------- homing: lift first, then tray. Same zero as GRBL.
uint8_t homeAxis(uint8_t a) {
  int8_t d = (S.homeDir & _BV(a)) ? -1 : 1; uint8_t m = a == X ? _BV(XLIM) : _BV(ZLIM);
  float search = -1.5 * S.travel[a];
  for (uint8_t n = 0; n < 2; n++) {
    if (!trig(a)) {
      startMove(a, lround(d * search * S.steps[a]), n ? S.homeFeed : S.homeSeek, m);
      if (!waitMove()) return 6;
      if (!hit) return 9;
    }
    watch = 0; delay(S.debounce);
    startMove(a, lround(-d * S.pulloff * S.steps[a]), S.homeSeek);
    if (!waitMove()) return 6;
    if (trig(a)) return 8;
    search = S.pulloff * 5;
  }
  float p = d < 0 ? S.travel[a] + S.pulloff : -S.pulloff;
  cli(); pos[a] = lround(p * S.steps[a]); sei();
  return 0;
}
bool doHome() {
  state = HOMING; homed = false;
  uint8_t e = homeAxis(Z); if (!e) e = homeAxis(X);
  if (e) { alarm(e); return false; }
  homed = true; state = IDLE; return true;
}

// ---------------------------------------------------------------- the SILAR program
bool programValid() {
  if (!progOk) return false;
  for (uint8_t i = 0; i < NP; i++) if (!isfinite(P[i])) return false;
  uint16_t o = P[P_ORDER];
  if (P[P_CYCLES] < 1 || P[P_CYCLES] > 10000 || P[P_ZU] <= P[P_ZD] || P[P_XF] <= 0 || P[P_ZF] <= 0 || P[P_ZFD] <= 0) return false;
  if (o != 123 && o != 1232 && o != 1323) return false;
  for (uint8_t i = P_IN1; i <= P_WAIT; i++) if (P[i] < 0 || P[i] > 86400) return false;
  if (P[P_RINSE] > 0 && (P[P_RS] <= 0 || P[P_RS] > (P[P_ZU] - P[P_ZD]) * 0.2001 || P[P_RN] < 1 || P[P_RN] > 20 || P[P_RF] <= 0)) return false;
  return true;
}
bool phase(uint8_t ph) { rph = ph; dwellLeft = 0; return true; }
bool armUp() { return wpos(Z) >= P[P_ZU] - 0.05; }
// phases: 1 turn, 2 lower, 3 rinse, 4 inside, 5 lift, 6 outside, 7 back to bath 1, 8 wait, 9 final
bool runFrom(uint16_t c0, uint8_t k0) {
  char ord[6]; itoa((int)P[P_ORDER], ord, 10); uint8_t n = strlen(ord); uint16_t N = P[P_CYCLES];
  for (rc = c0; rc <= N; rc++) {
    for (rk = (rc == c0 ? k0 : 0); rk < n; rk++) {
      uint8_t i = ord[rk] - '1'; float in = P[P_IN1 + i];
      ringSave(rc, rk);
      phase(1); if (!armUp()) { alarm(2); return false; }
      if (!goTo(X, P[P_X1 + i], P[P_XF])) return false;
      phase(2); if (!goTo(Z, P[P_ZD], P[P_ZFD])) return false;
      if ((uint8_t)P[P_RINSE] & _BV(i)) {
        phase(3); uint8_t rn = P[P_RN]; in -= rn * 2 * P[P_RS] / P[P_RF] * 60; if (in < 0) in = 0;
        for (uint8_t r = 0; r < rn; r++) { if (!goTo(Z, P[P_ZD] + P[P_RS], P[P_RF])) return false; if (!goTo(Z, P[P_ZD], P[P_RF])) return false; }
      }
      phase(4); if (!waitMs(in * 1000)) return false;
      phase(5); if (!goTo(Z, P[P_ZU], P[P_ZF])) return false;
      phase(6); if (pauseLift) { pauseLift = false; if (!pauseHere()) return false; }
      if (!waitMs(P[P_OUT1 + i] * 1000)) return false;
    }
    rk = n - 1;
    phase(7); if (!armUp()) { alarm(2); return false; }
    if (!goTo(X, P[P_X1], P[P_XF])) return false;
    phase(8); if (!waitMs(P[P_WAIT] * 1000)) return false;
    for (uint8_t t = P_TAKE; t < NP; t++) if ((uint16_t)P[t] == rc && rc < N) { takePause = true; if (!pauseHere()) return false; takePause = false; break; }
  }
  rc = N; phase(9);
  return goTo(Z, P[P_ZU], P[P_ZF]) && goTo(X, P[P_X1], P[P_XF]);
}
void runProgram(uint16_t c, uint8_t k) {
  stopC = 0; running = true; state = RUN; pauseLift = takePause = false; rtPauseLift = false;
  if (c == 1 && k == 0) { ringClear(); }
  bool done = runFrom(c, k);
  running = false; pauseLift = takePause = false;
  if (done) { ringClear(); state = IDLE; pf(F("[SILAR:DONE ")); pu(rc); pc(']'); nl(); }
}

// ---------------------------------------------------------------- commands
bool num(const char *s, char k, float &v) { const char *p = strchr(s, k); if (!p) return false; char *e; v = strtod(p + 1, &e); return e != p + 1 && isfinite(v); }
void setting(uint8_t n, float v) {
  pc('$'); pu(n); pc('='); if (n < 10 || n == 10 || (n >= 20 && n <= 23) || n == 26) pu((uint32_t)v); else pfl(v); nl();
}
void dump() {
  setting(0, S.pulse); setting(1, S.idleLock); setting(2, S.stepInv); setting(3, S.dirInv); setting(4, !!(S.flags & F_INV_EN)); setting(5, !!(S.flags & F_INVLIM));
  setting(10, S.report); setting(20, !!(S.flags & F_SOFT)); setting(21, !!(S.flags & F_HARD)); setting(22, !!(S.flags & F_HOME)); setting(23, S.homeDir);
  setting(24, S.homeFeed); setting(25, S.homeSeek); setting(26, S.debounce); setting(27, S.pulloff);
  for (uint8_t i = 0; i < 3; i++) setting(100 + i, S.steps[i]);
  for (uint8_t i = 0; i < 3; i++) setting(110 + i, S.rate[i]);
  for (uint8_t i = 0; i < 3; i++) setting(120 + i, S.accel[i] / 3600);
  for (uint8_t i = 0; i < 3; i++) setting(130 + i, -S.travel[i]);
}
void flag(uint8_t f, float v) { if (v != 0) S.flags |= f; else S.flags &= ~f; }
uint8_t setSetting(int n, float v) {
  if (!isfinite(v) || v < 0) return 4;
  switch (n) {
    case 0: S.pulse = v; break; case 1: S.idleLock = v; break; case 2: S.stepInv = v; break; case 3: S.dirInv = v; break;
    case 4: flag(F_INV_EN, v); break; case 5: flag(F_INVLIM, v); break; case 10: S.report = v; break;
    case 20: flag(F_SOFT, v); break; case 21: flag(F_HARD, v); break; case 22: flag(F_HOME, v); if (v == 0) S.flags &= ~F_SOFT; break;
    case 23: S.homeDir = v; break; case 24: if (v <= 0) return 4; S.homeFeed = v; break; case 25: if (v <= 0) return 4; S.homeSeek = v; break;
    case 26: S.debounce = v; break; case 27: S.pulloff = v; break;
    case 11: case 12: case 30: case 31: case 32: break;
    default:
      if (n >= 100 && n <= 102) { if (v <= 0) return 4; S.steps[n - 100] = v; } else if (n >= 110 && n <= 112) { if (v <= 0) return 4; S.rate[n - 110] = v; }
      else if (n >= 120 && n <= 122) { if (v <= 0) return 4; S.accel[n - 120] = v * 3600; } else if (n >= 130 && n <= 132) { if (v <= 0) return 4; S.travel[n - 130] = -v; } else return 3;
  }
  saveSettings(); return 0;
}
float modalF = 0;
uint8_t gcode(char *s) {
  float v, f;
  if (!strncmp(s, "G4", 2)) { if (!num(s, 'P', v) || v < 0 || v > 86400) return 2; state = RUN; soak = true; bool done = waitMs(v * 1000); soak = false; if (done) state = IDLE; return 0; }
  if (!strncmp(s, "G10", 3)) {
    if (!strstr(s, "L20")) return 20;
    const char *ax_ = "XYZ"; for (uint8_t i = 0; i < 3; i++) if (num(s + 3, ax_[i], v)) g54[i] = mpos(i) - v;
    eeWrite(EE_G54, g54, sizeof g54); return 0;
  }
  bool jog = !strncmp(s, "$J=", 3), rel = strstr(s, "G91");
  if (num(s, 'F', f)) { if (f <= 0) return 22; if (!jog) modalF = f; } else f = modalF;
  const char *names = "XYZ"; uint8_t axis = 255, count = 0;
  for (uint8_t i = 0; i < 3; i++) if (num(s, names[i], v)) { axis = i; count++; }
  if (!count) return 0;                                                 // G21 G90 G54 and similar
  if (count > 1) return 21;                                             // one motor at a time
  if (f <= 0) return 22;
  num(s, names[axis], v);
  int32_t p; cli(); p = pos[axis]; sei();
  int32_t st = rel ? lround(v * S.steps[axis]) : lround((v + g54[axis]) * S.steps[axis]) - p;
  state = jog ? JOG : RUN; rtJogCancel = false; startMove(axis, st, f);
  return 0;
}
void answer(uint8_t e) { if (e) { pf(F("error:")); pu(e); } else pf(F("ok")); nl(); }
void command(char *s) {
  if (!*s) { answer(0); return; }
  if (!strcmp_P(s, PSTR("$$"))) { dump(); answer(0); return; }
  if (!strcmp_P(s, PSTR("$#"))) { pf(F("[G54:")); for (uint8_t i = 0; i < 3; i++) { if (i) pc(','); pfl(g54[i]); } pc(']'); nl(); answer(0); return; }
  if (!strcmp_P(s, PSTR("$I"))) { pf(F("[VER:SILAR UNO 1.1]")); nl(); if (stopC && !running) { pf(F("[SILAR:UNFINISHED ")); pu(stopC); pc(','); pu(stopK); pc(']'); nl(); } answer(0); return; }
  if (!strcmp_P(s, PSTR("$P"))) { for (uint8_t i = 0; i < NP; i++) { pf(F("[P:")); pu(i); pc('='); pfl(P[i]); pc(']'); nl(); } answer(progOk ? 0 : 60); return; }
  if (running) { answer(9); return; }
  if (!strcmp_P(s, PSTR("$X"))) { if (state == ALARM) state = IDLE; answer(0); return; }
  if (!strcmp_P(s, PSTR("$H"))) { if (!(S.flags & F_HOME)) { answer(5); return; } if (doHome()) answer(0); return; }
  if (!strcmp_P(s, PSTR("$GX"))) { ringClear(); stopC = 0; answer(0); return; }
  if (!strcmp_P(s, PSTR("$PS"))) { progOk = true; if (!programValid()) { progOk = false; answer(61); return; } eeWrite(EE_PROG, P, sizeof P); answer(0); return; }
  if (s[0] == '$' && s[1] == 'P') { char *e; long n = strtol(s + 2, &e, 10); if (*e != '=' || n < 0 || n >= NP) { answer(3); return; } float v = strtod(e + 1, 0); if (!isfinite(v)) { answer(2); return; } P[n] = v; progOk = false; answer(0); return; }
  if (s[0] == '$' && s[1] >= '0' && s[1] <= '9') { char *e; long n = strtol(s + 1, &e, 10); answer(*e == '=' ? setSetting(n, strtod(e + 1, 0)) : 3); return; }
  if (state == ALARM) { answer(9); return; }
  if (!strcmp_P(s, PSTR("$GO")) || !strcmp_P(s, PSTR("$GC"))) {
    bool c = s[2] == 'C';
    if (!programValid()) { answer(61); return; }
    if (!armUp() || (!c && (fabs(wpos(Z) - P[P_ZU]) > 0.05 || fabs(wpos(X) - P[P_X1]) > 0.05))) { answer(62); return; }
    if (c && !stopC) { answer(63); return; }
    uint16_t cy = c ? stopC : 1; uint8_t k = c ? stopK : 0; answer(0); runProgram(cy, k); return;
  }
  uint8_t e = gcode(s); if (rtStop) return; answer(e);
}
char line[84]; uint8_t ln = 0; bool over = false;
void lines() {                                  // takes at most one full line
  while (rxt != rxh) {
    char c = rx[rxt]; rxt++;
    if (c == '\n') { line[ln] = 0; bool o = over; ln = 0; over = false; if (o) answer(11); else { char b[84]; strcpy(b, line); command(b); } return; }
    if (c == ' ') { if (ln < 82) line[ln++] = ' '; continue; }
    if (c >= 'a' && c <= 'z') c -= 32;
    if (ln < 82) line[ln++] = c; else over = true;
  }
}
void handleStop() {                             // everything off at once; films stay where they are
  bool was = running || state == RUN || state == JOG || state == HOMING || state == HOLD; static uint8_t n;
  cli(); stopNow(); rxt = rxh; rtStop = rtHold = rtResume = rtStatus = rtJogCancel = rtPauseLift = false; sei();
  ln = 0; over = false; running = false; pauseLift = takePause = false; dwellLeft = 0;
  if (was) { homed = false; alarm(state == HOMING ? 6 : 3); ringLoad(); }
  (void)n; banner();
}

void setup() {
  DDRD |= 0xFC; DDRB |= _BV(ENABLE_BIT); DDRB &= ~(_BV(XLIM) | _BV(ZLIM)); PORTB |= _BV(XLIM) | _BV(ZLIM); DDRC &= ~7; PORTC |= 7;
  if (eeprom_read_byte((uint8_t *)0) != 10 || !eeRead(EE_SET, &S, sizeof S) || !(S.steps[0] > 0) || !(S.steps[2] > 0)) { defaults(); saveSettings(); }
  PORTD = (PORTD & 3) | ((S.stepInv & 7) << 2);
  if (!eeRead(EE_G54, g54, sizeof g54) || !isfinite(g54[0]) || !isfinite(g54[2])) memset(g54, 0, sizeof g54);
  progOk = eeRead(EE_PROG, P, sizeof P); if (!progOk) memset(P, 0, sizeof P); else progOk = programValid();
  ringLoad(); if (!progOk) stopC = 0;
  motors(S.idleLock == 255);
  UBRR0 = 16; UCSR0A = _BV(U2X0); UCSR0C = 6; UCSR0B = _BV(RXEN0) | _BV(TXEN0) | _BV(RXCIE0);     // 115200
  TCCR1A = 0; TCCR1B = _BV(CS11); TIMSK1 = 0;                                                       // 2 MHz step clock
  TCCR2A = _BV(WGM21); TCCR2B = _BV(CS22); OCR2A = 249; TIMSK2 = _BV(OCIE2A);                       // 1 ms speed clock
  sei();
  if (S.flags & F_HOME) state = ALARM;
  banner();
}
void loop() {
  static uint32_t quiet = 0;
  if (!service()) { handleStop(); return; }
  if (moving || left || state == HOLD) { quiet = millis(); if (!waitMove()) return; }
  if (state == RUN || state == JOG) state = IDLE;
  if (S.idleLock != 255 && millis() - quiet > S.idleLock && state != ALARM) motors(false);
  lines();
}

# PilotBench Light Control v1.0

For a Thorlabs SOLIS LED connected to a DC2200 via USB. The public GitHub Pages module is for planning and accelerated simulation only. Actual control uses a local browser page served by Python on the instrument PC; no public server or network access to hardware.

## Windows setup
1. Install the DC2200 driver and a compatible VISA runtime (as used by your existing Python script).
2. Download index.html and bridge.py from this folder into the same local folder.
3. Close the Thorlabs control software and any other program using the device.
4. In a terminal in that folder run:
   ```
   python -m pip install pyvisa
   python bridge.py
   ```
5. The local browser page opens at http://127.0.0.1:8765. Refresh devices, select the DC2200 and click Detect LED / limits. Verify LED rating, cooling, optical shielding and maximum current before starting. Start requires confirmation.
6. Stop requests LED OFF; check the controller directly if OFF is not confirmed. Ctrl+C in the terminal requests shutdown and waits for the worker. A browser closure does not stop the local program. Never leave hazardous illumination unattended.

The bridge binds only to localhost and checks a per-session token and request origin. Do not expose it to the network. The original Python script's SCPI commands are retained; hardware operation and timing are not yet validated. The bridge rejects unknown or changed current limits and does not increase the instrument's current limit. The current percentage is not optical-power percentage. Software/USB timing is not precision triggering. Each step is held from the actual transition; communication overhead may extend total time. Logs and a compiled program are saved under logs/ next to the bridge. The UI can export CSV and save/load program JSON, including the original desktop program format. Simulation is accelerated and can skip very short visual steps; it does not operate the LED.

If the USB resource is not listed, verify the VISA runtime and that the DC2200 appears as a USB instrument with VID 0x1313 and PID 0x80C8. The local interface requires the two downloaded files; the public page alone cannot control the device.

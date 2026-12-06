from PIL import Image
from pathlib import Path
root=Path(__file__).resolve().parents[1]
im=Image.open(root/"extension"/"icon128.png").convert("RGBA")
im.save(root/"setup"/"plotbench.ico",sizes=[(16,16),(32,32),(48,48),(64,64),(128,128)])

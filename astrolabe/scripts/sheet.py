# Contact sheet: python3 scripts/sheet.py out.png cols a.png b.png ...
import sys
from PIL import Image
out, cols, files = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
ims = [Image.open(f).convert('RGB') for f in files]
w, h = ims[0].size
rows = (len(ims) + cols - 1) // cols
sheet = Image.new('RGB', (w * cols, h * rows))
for k, im in enumerate(ims):
    sheet.paste(im.resize((w, h)), ((k % cols) * w, (k // cols) * h))
scale = min(1.0, 2000 / sheet.width)
if scale < 1: sheet = sheet.resize((int(sheet.width * scale), int(sheet.height * scale)), Image.LANCZOS)
sheet.save(out)

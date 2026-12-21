from PIL import Image, ImageDraw
import sys
S=1024; im=Image.new('RGBA',(S,S)); d=ImageDraw.Draw(im)
d.rounded_rectangle((20,20,S-20,S-20),220,fill=(14,16,20,255),outline=(40,44,53,255),width=16)
d.arc((190,230,834,874),150,390,fill=(40,44,53,255),width=86)
d.arc((190,230,834,874),150,325,fill=(118,185,0,255),width=86)
d.polygon([(476,520),(548,592),(742,360)],fill=(234,236,240,255)); d.ellipse((452,496,572,616),fill=(234,236,240,255))
im.save(sys.argv[1],sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])

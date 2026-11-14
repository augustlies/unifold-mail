import sys
raw,js,out=sys.argv[1:4]
s=open(raw).read()
css=open('proto.css').read()
s=s.replace('</head>','<style id="uf-proto">\n'+css+'\n</style>\n</head>',1)
if js!='-': s=s.replace('</body>','<script>\n'+open(js).read()+'\n</script>\n</body>')
open(out,'w').write(s)

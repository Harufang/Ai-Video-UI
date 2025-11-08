from safetensors.torch import load_file
import os
p=r"C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\models\diffusion_models\Wan22framepackByLvminZhangBased_framepacki2vFp8.safetensors"
print('File exists:', os.path.exists(p))
try:
    sd = load_file(p)
    keys=sorted(sd.keys())
    print('Total keys:', len(keys))
    for k in keys[:200]:
        print(k)
    if len(keys)>200:
        print('...')
except Exception as e:
    print('ERR', repr(e))

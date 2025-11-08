from safetensors import safe_open
p = r"C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\models\vae\hunyuan_video_vae_bf16.safetensors"
print('File exists:', __import__('os').path.exists(p))
with safe_open(p, framework='pt', device='cpu') as f:
    keys = list(f.keys())
    print('Total keys:', len(keys))
    for k in keys[:200]:
        print(k)
    if len(keys) > 200:
        print('...')

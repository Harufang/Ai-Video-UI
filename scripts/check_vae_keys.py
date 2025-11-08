from comfy.utils import load_torch_file
p = r"C:\Users\Benjamin THUBERT\Videos\SDWAN\ComfyUI-master\models\vae\hunyuan_video_vae_bf16.safetensors"
print('Loading:', p)
sd = load_torch_file(p, safe_load=True)
print('Keys count:', len(sd.keys()))
# Search for key
for key in ['decoder.conv_norm_out.weight', 'decoder.conv_out.weight', 'conv_norm_out.weight']:
    print(key, 'in sd?', key in sd)
# Show first 80 keys
for i, k in enumerate(sorted(sd.keys())):
    if i<80:
        print(k)
    else:
        break
print('...done')

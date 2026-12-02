# Upscaling models

Files used by the Upscale tool (`/image-tools/upscale`). They are only downloaded
when someone picks an AI option, then saved in the browser so they work offline.
A future desktop app can bundle this folder so nothing is downloaded at all.

| Path | What it is | Source | Licence |
|---|---|---|---|
| `esrgan-slim/x2`, `esrgan-slim/x4` | "AI – Quick" models (TensorFlow.js layers models) | npm `@upscalerjs/esrgan-slim@1.0.0` (`models/`) | MIT, © 2022 Kevin Scott (`esrgan-slim/LICENSE`) |
| `real-esrgan/realesr-general-x4v3.onnx` | "AI – Best" model | Converted from the official `realesr-general-x4v3.pth` (Real-ESRGAN release v0.2.5.0) to ONNX (opset 17, float32). Output matches PyTorch to within 5e-6. | BSD-3-Clause, © 2021 Xintao Wang (`real-esrgan/LICENSE`) |
| `onnxruntime/ort-wasm-simd-threaded.jsep.wasm` | Engine that runs the "AI – Best" model (WebGPU + CPU) | npm `onnxruntime-web@1.31.1` (`dist/`) | MIT, © Microsoft Corporation (`onnxruntime/LICENSE`) |

## Checksums (SHA-256)

```
realesr-general-x4v3.pth (original)   8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292
real-esrgan/realesr-general-x4v3.onnx 3439a9e4cd26c4cdfff28f82f00411a7a4f06e7f72a1efdc664479f1e2bf0690
onnxruntime/ort-wasm-simd-threaded.jsep.wasm 5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f
esrgan-slim/x2/group1-shard1of1.bin   5cb464ae4d390ce0a771afd5feaf60fbfcdb18ab48a56db98cdf6b88202369de
esrgan-slim/x4/group1-shard1of1.bin   82637daaf3ba024df5e9da2389e8992e7a6e8a992ba6268ce6bc490c92e9516e
```

If you update `onnxruntime-web`, copy the matching `.jsep.wasm` from
`node_modules/onnxruntime-web/dist/` here too: the engine file must match the
package version.

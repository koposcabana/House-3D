# Corner detection files

- `rooms.onnx`: PP-MobileSeg base trained on ADE20K, from PaddleSeg, converted to ONNX at https://huggingface.co/srom5/pp-mobileseg-base-ade20k-onnx. Apache License 2.0 (`LICENSE-model.txt`). Changed here: the 150 classes are merged into other, wall, floor and ceiling, and the output is one of those four per pixel.
- `ort.wasm.min.mjs`, `ort-wasm-simd-threaded.mjs`, `ort-wasm-simd-threaded.wasm`: onnxruntime-web 1.31.1. MIT License (`LICENSE-onnxruntime.txt`).

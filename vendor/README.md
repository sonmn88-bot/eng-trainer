# vendor — 밖에서 가져온 파일 (수정하지 않음)
'내 단어 → 사진으로 넣기'가 쓰는 파일. 처음 쓸 때 한 번만 받고(약 10MB) 기기에 저장된다(`sw.js`의 KEEP).

| 파일 | 출처 | 라이선스 |
|---|---|---|
| `ocr/ort*` | onnxruntime-web 1.31.1 (npm) | MIT, © Microsoft |
| `ocr/det.onnx`, `ocr/rec.onnx`, `ocr/dict.txt` | PaddleOCR PP-OCRv6 tiny. npm `@img-text-selection/model-ppocrv6-tiny` 1.1.0, 해시는 PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models 원본과 같음 | Apache-2.0 |
| `dict/enko.txt` | npm `@langle/en-ko` 2026.1224.2 (영어·한국어 위키낱말사전 기여자, 일부 뜻은 AI가 씀)을 `tests/build-enko.js`로 고르고 줄임 | CC BY-SA 4.0 (이 파일도 같은 조건) |

파일을 새 버전으로 바꾸면 `sw.js`의 `KEEP` 이름도 올릴 것.

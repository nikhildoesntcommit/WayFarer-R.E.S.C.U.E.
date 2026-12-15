# Depth model in the iPhone app

The net on iPhones without LiDAR uses **Depth Anything V2 (small)**, as converted to Core ML by Apple:
<https://huggingface.co/apple/coreml-depth-anything-v2-small>, revision `cfef6f6`, file
`DepthAnythingV2SmallF16P6.mlpackage`, unchanged. Licence: **Apache-2.0**. It is fetched and checked by
`scripts/depth-model.mjs`, is not kept in this repository, and runs on the phone only: no picture leaves it.

Yang, L. et al. (2024). Depth Anything V2. arXiv:2406.09414.

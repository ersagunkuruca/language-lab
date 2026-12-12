#!/bin/sh
# WebGPU on the CPU for compiler/test/c-gpu.test.ts (G29f2,
# docs/design/targets/GPU-DESKTOP.md): Mesa's lavapipe (Vulkan on the
# CPU) and wgpu-native's library and headers, from the wgpu wheel on PyPI
# (wgpu-py ships them). Prints TERS_WGPU=<folder> for $GITHUB_ENV.
set -e
dir="${1:-$HOME/wgpu}"
if [ ! -e /usr/share/vulkan/icd.d/lvp_icd.json ]; then
  sudo apt-get update -q >/dev/null && sudo apt-get install -y -q mesa-vulkan-drivers >/dev/null
fi
if [ ! -e "$dir/webgpu.h" ]; then
  mkdir -p "$dir/wheel"
  pip download -q --no-deps --only-binary :all: --platform manylinux_2_28_x86_64 wgpu==0.33.0 -d "$dir/wheel"
  python3 -I -c "
import sys, zipfile, glob
z = zipfile.ZipFile(glob.glob(sys.argv[1] + '/wheel/*.whl')[0])
for n in ['webgpu.h', 'wgpu.h', 'libwgpu_native-release.so']:
    open(sys.argv[1] + '/' + n, 'wb').write(z.read('wgpu/resources/' + n))
" "$dir"
fi
echo "TERS_WGPU=$dir"

@echo off
echo ========================================
echo  Compiling Navier-Stokes Solver to WASM
echo ========================================

where emcc >nul 2>nul
if %errorlevel% neq 0 (
    echo ERROR: Emscripten not found. Please install Emscripten SDK:
    echo   git clone https://github.com/emscripten-core/emsdk.git
    echo   cd emsdk
    echo   emsdk install latest
    echo   emsdk activate latest
    echo   emsdk_env.bat
    exit /b 1
)

if not exist "..\public\wasm" mkdir "..\public\wasm"

emcc fluid_solver.cpp ^
    -o ../public/wasm/fluid_solver.js ^
    -s EXPORTED_FUNCTIONS="['_fluid_init','_fluid_destroy','_fluid_set_params','_fluid_get_dt','_fluid_get_diff','_fluid_get_visc','_fluid_get_n','_fluid_add_density','_fluid_add_velocity','_fluid_step','_fluid_get_density','_fluid_get_velocity_u','_fluid_get_velocity_v','_fluid_get_data_size']" ^
    -s EXPORTED_RUNTIME_METHODS="['ccall','cwrap','HEAPF32','_malloc','_free']" ^
    -O3 ^
    -s ALLOW_MEMORY_GROWTH=1 ^
    -s INITIAL_MEMORY=16777216 ^
    -s MODULARIZE=1 ^
    -s EXPORT_NAME="FluidSolver" ^
    -s FILESYSTEM=0 ^
    -s ENVIRONMENT="web" ^
    --no-entry

if %errorlevel% equ 0 (
    echo.
    echo SUCCESS: WASM compiled successfully!
    echo Output: public\wasm\fluid_solver.js + fluid_solver.wasm
) else (
    echo.
    echo ERROR: Compilation failed!
    exit /b 1
)

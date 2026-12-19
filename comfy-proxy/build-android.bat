@echo off
REM ============================================================
REM  build-android.bat
REM  Build APK cho AI Photo Editor
REM  Bo cong cu build duoc dat tren o H de khong chiem dung luong o C
REM ============================================================
setlocal

REM Do not delete the live dist folder or rewrite the user's API configuration.
cd /d "%~dp0fe"
echo [1/4] Building frontend without restarting backend...
call "%~dp0..\..\docx\_build_fe.bat"
if errorlevel 1 exit /b 1
cd /d "%~dp0fe"

echo [2/4] Syncing to Android...
call npx cap sync android
if errorlevel 1 exit /b 1

echo [3/4] Building APK with JDK 21...
cd android
set "JAVA_HOME=%~dp0fe\.tools\jdk-21\jdk-21.0.12.1+1"
set "ANDROID_HOME=H:\androi-build-tool\Android\Sdk"
set "ANDROID_SDK_ROOT=H:\androi-build-tool\Android\Sdk"
set "GRADLE_USER_HOME=H:\androi-build-tool\GradleCache"
call gradlew.bat assembleDebug
if errorlevel 1 exit /b 1

echo [4/4] Copying APK to comfy-proxy\app ...
REM Moi lan build: luu 1 ban co ngay gio (giu lich su) + ghi de ImageGen-moi-nhat.apk (ban de cai nhanh).
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmm"') do set "STAMP=%%i"
if not exist "%~dp0app" mkdir "%~dp0app"
copy /y "app\build\outputs\apk\debug\app-debug.apk" "%~dp0app\ImageGen-%STAMP%.apk" >nul
if errorlevel 1 exit /b 1
copy /y "app\build\outputs\apk\debug\app-debug.apk" "%~dp0app\ImageGen-moi-nhat.apk" >nul
if errorlevel 1 exit /b 1

echo.
echo Done! APK:
echo   %~dp0app\ImageGen-%STAMP%.apk
echo   %~dp0app\ImageGen-moi-nhat.apk
if /i not "%~1"=="--noninteractive" pause
exit /b 0

@echo off
REM ============================================================
REM  build-android.bat
REM  Build APK cho AI Photo Editor
REM  Bo cong cu build duoc dat tren o H de khong chiem dung luong o C
REM ============================================================
setlocal

REM Dong nay de thay doi IP LAN neu can
set LAN_IP=192.168.60.51

echo [1/5] Cleaning old build...
cd /d "%~dp0client"
if exist android\app\build rmdir /s /q android\app\build
if exist dist rmdir /s /q dist

echo [2/5] Updating API base URL in src/api.js...
powershell -NoProfile -Command "(Get-Content 'src\api.js' -Raw) -replace \"export const SERVER_IP = '[^']+';\", \"export const SERVER_IP = '%LAN_IP%';\" | Set-Content 'src\api.js' -NoNewline"

echo [3/5] Building React app...
call npm run build

echo [4/5] Syncing to Android...
call npx cap sync android

echo [5/5] Building APK with JDK 21...
cd android
set "JAVA_HOME=%~dp0client\.tools\jdk-21\jdk-21.0.12.1+1"
set "ANDROID_HOME=H:\androi-build-tool\Android\Sdk"
set "ANDROID_SDK_ROOT=H:\androi-build-tool\Android\Sdk"
set "GRADLE_USER_HOME=H:\androi-build-tool\GradleCache"
call gradlew.bat assembleDebug

echo.
echo Done! APK:
dir /s /b app\build\outputs\apk\debug\*.apk
pause

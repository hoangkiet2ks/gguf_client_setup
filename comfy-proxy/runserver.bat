@echo off
cd /d "%~dp0"
title ComfyUI Proxy Server
echo Starting ComfyUI Proxy Server...
node be\server.js

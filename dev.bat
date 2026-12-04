@echo off
echo ========================================================
echo   AuditFlow - Development Mode Launch
echo ========================================================
echo.
start cmd /k "echo Starting Server... && cd server && npm run dev"
start cmd /k "echo Starting Client... && cd client && npm run dev"
echo Backend running on http://localhost:5000
echo Frontend running on http://localhost:3000
pause

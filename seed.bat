@echo off
echo Running Database Push and Seed...
cmd /c "npm run db:push && npm run db:seed"
pause

@echo off
echo Running Comprehensive Backend Integration Tests...
cmd /c "set NODE_ENV=test&& cd server && npx tsx src/test-all-apis.ts"
pause

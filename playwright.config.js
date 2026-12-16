import {defineConfig} from '@playwright/test'

const port = process.env.PW_PORT || '5173'
const baseURL = 'http://localhost:' + port

export default defineConfig({
  testDir: 'tests/e2e',
  use: {baseURL, trace: 'retain-on-failure'},
  webServer: {command: 'npm run dev -- --strictPort --port ' + port, url: baseURL, reuseExistingServer: !process.env.CI},
  projects: [
    {name: 'desktop', use: {viewport: {width: 1280, height: 800}}},
    {name: 'phone', use: {hasTouch: true, viewport: {width: 390, height: 844}}},
    {name: 'firefox', use: {browserName: 'firefox', viewport: {width: 1024, height: 768}}},
    {name: 'webkit', use: {browserName: 'webkit', hasTouch: true, viewport: {width: 844, height: 390}}}
  ]
})

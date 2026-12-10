export default async ({ shot, js, tap, tapText, touchText, sleep }) => {
  await tap(29, 85); await sleep(1000)
  await tapText('button', 'Manager'); await sleep(1500)
  await sleep(800); await touchText('.phone-row-title', 'GeckIt'); await sleep(2500)
  await shot('manager')
  console.log('LOG ' + await js('window.__err + JSON.stringify(window.__calls.filter(c=>c.includes("default")))'))
}

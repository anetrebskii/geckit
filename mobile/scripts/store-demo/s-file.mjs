export default async ({ shot, js, touchText, tapText, sleep }) => {
  await tapText('.phone-row-title', 'Add --max-width flag'); await sleep(2000)
  await shot('convo2')
  await tapText('code, a, button', 'README.md'); await sleep(2000)
  await shot('file')
  console.log('LOG ' + await js('(window.__err||"") + JSON.stringify(window.__calls.filter(c=>c.includes("default")))'))
}

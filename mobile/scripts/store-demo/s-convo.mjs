export default async ({ shot, js, tapText, sleep }) => {
  await shot('board')
  await tapText('.phone-row-title', 'Trail difficulty ratings'); await sleep(2500)
  await shot('convo')
  await tapText('button', '1/5'); await sleep(1500)
  await shot('checklist')
  console.log('LOG ' + await js('document.body.innerText.slice(-1200)'))
}

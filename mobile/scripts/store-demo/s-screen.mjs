export default async ({ shot, js, cdp, tap, tapText, sleep }) => {
  await tap(370, 85); await sleep(2500)
  const m = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }) }
  await m(150, 452); await sleep(100); await m(150, 452); await sleep(1200)
  await tapText('button', 'Control'); await sleep(1200)
  await shot('screen')
}

export default async ({ shot, js, sleep }) => { await sleep(1500); await shot('pair'); console.log('LOG ' + await js('(window.__err||"").slice(0,300) + document.body.innerText.slice(0,400)')) }

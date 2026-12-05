// A Mac screen drawn on a canvas: a browser on the trailmap page with a location prompt and the pointer on Allow.
export function macStream(): MediaStream {
  const W = 1512, H = 982
  const c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2
  const g = c.getContext('2d')!
  g.scale(2, 2)
  const rr = (x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.roundRect(x, y, w, h, r) }
  const font = (px: number, w = 400) => { g.font = `${w} ${px}px -apple-system, "SF Pro Text", system-ui` }
  const wall = g.createLinearGradient(0, 0, W, H); wall.addColorStop(0, '#3d6a8f'); wall.addColorStop(0.55, '#7a8fae'); wall.addColorStop(1, '#c39b8a')
  g.fillStyle = wall; g.fillRect(0, 0, W, H)
  g.fillStyle = 'rgba(240,240,245,.72)'; g.fillRect(0, 0, W, 30)
  g.fillStyle = '#111'; font(14, 700); g.fillText('', 20, 20); g.fillText('Chrome', 48, 20); font(14)
  ;['File', 'Edit', 'View', 'History', 'Bookmarks', 'Window', 'Help'].reduce((x, w) => { g.fillText(w, x, 20); return x + g.measureText(w).width + 22 }, 124)
  g.fillText('Thu 19 Nov  9:41', W - 140, 20)
  const bx = 70, by = 56, bw = W - 140, bh = H - 120
  g.save(); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 40; g.shadowOffsetY = 12; rr(bx, by, bw, bh, 12); g.fillStyle = '#fff'; g.fill(); g.restore()
  g.save(); rr(bx, by, bw, bh, 12); g.clip()
  g.fillStyle = '#dee1e6'; g.fillRect(bx, by, bw, 44)
  ;['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(bx + 22 + i * 20, by + 22, 6.5, 0, 7); g.fill() })
  rr(bx + 100, by + 8, 240, 36, 10); g.fillStyle = '#fff'; g.fill(); g.fillStyle = '#222'; font(13); g.fillText('Trailmap - Ridge Loop', bx + 120, by + 31)
  g.fillStyle = '#fff'; g.fillRect(bx, by + 44, bw, 42)
  rr(bx + 110, by + 51, bw - 220, 28, 14); g.fillStyle = '#f1f3f4'; g.fill(); g.fillStyle = '#444'; font(14); g.fillText('localhost:3000/trail/12', bx + 134, by + 70)
  g.fillStyle = '#e8e8e8'; g.fillRect(bx, by + 86, bw, 1)
  const px = bx, py = by + 87
  g.fillStyle = '#f7f5ef'; g.fillRect(px, py, bw, bh - 87)
  g.fillStyle = '#1f3d2b'; font(28, 700); g.fillText('Ridge Loop', px + 40, py + 56)
  font(16); g.fillStyle = '#5b6b60'; g.fillText('11.4 km  ·  640 m gain  ·  Moderate', px + 40, py + 86)
  ;['Shade', 'Water on route', 'Dogs allowed'].forEach((t, i) => { const x = px + 40 + i * 150; rr(x, py + 104, 136, 32, 16); g.fillStyle = '#e6ece4'; g.fill(); g.fillStyle = '#2d5a3c'; font(14, 500); g.fillText(t, x + 16, py + 125) })
  const mx = px + 40, my = py + 160, mw = bw - 80 - 360, mh = bh - 87 - 200
  rr(mx, my, mw, mh, 14); g.fillStyle = '#e3ebdc'; g.fill()
  g.save(); rr(mx, my, mw, mh, 14); g.clip()
  g.fillStyle = 'rgba(160,190,150,.35)'; [[0.25, 0.3, 160], [0.7, 0.65, 210], [0.45, 0.85, 120]].forEach(([fx, fy, r]) => { g.beginPath(); g.arc(mx + mw * fx, my + mh * fy, r, 0, 7); g.fill() })
  g.lineWidth = 5; g.lineCap = 'round'
  g.strokeStyle = '#2f6b3f'; g.beginPath(); g.moveTo(mx + 60, my + 90); g.bezierCurveTo(mx + 300, my + 40, mx + 420, my + 260, mx + mw - 80, my + 200); g.stroke()
  g.strokeStyle = '#c4523f'; g.beginPath(); g.moveTo(mx + 120, my + mh - 60); g.bezierCurveTo(mx + 300, my + mh - 300, mx + 600, my + 200, mx + mw - 40, my + 120); g.stroke()
  g.restore()
  g.fillStyle = '#1f3d2b'; font(18, 700); g.fillText('Elevation', mx + mw + 30, my + 24)
  g.strokeStyle = '#2f6b3f'; g.lineWidth = 3; g.beginPath(); g.moveTo(mx + mw + 30, my + 140); g.bezierCurveTo(mx + mw + 120, my + 40, mx + mw + 200, my + 160, mx + mw + 320, my + 70); g.stroke()
  for (let i = 0; i < 3; i++) { rr(mx + mw + 30, my + 190 + i * 96, 290, 80, 12); g.fillStyle = '#fff'; g.fill(); g.fillStyle = '#ddd'; g.fillRect(mx + mw + 46, my + 212 + i * 96, 180, 10); g.fillRect(mx + mw + 46, my + 232 + i * 96, 120, 10) }
  g.restore()
  const dx = bx + 110, dy = by + 82
  g.save(); g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowBlur = 24; g.shadowOffsetY = 6; rr(dx, dy, 330, 150, 12); g.fillStyle = '#fff'; g.fill(); g.restore()
  g.fillStyle = '#202124'; font(15, 600); g.fillText('localhost:3000 wants to', dx + 20, dy + 32)
  font(14); g.fillStyle = '#3c4043'; g.fillText('📍  Know your location', dx + 20, dy + 66)
  g.fillStyle = '#5f6368'; font(18); g.fillText('×', dx + 300, dy + 30)
  rr(dx + 120, dy + 98, 90, 34, 17); g.strokeStyle = '#dadce0'; g.lineWidth = 1; g.stroke(); g.fillStyle = '#1a73e8'; font(14, 600); g.fillText('Block', dx + 146, dy + 120)
  rr(dx + 220, dy + 98, 90, 34, 17); g.fillStyle = '#1a73e8'; g.fill(); g.fillStyle = '#fff'; g.fillText('Allow', dx + 246, dy + 120)
  const cx = dx + 262, cy = dy + 118
  g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx, cy + 22); g.lineTo(cx + 6, cy + 17); g.lineTo(cx + 10, cy + 26); g.lineTo(cx + 14, cy + 24); g.lineTo(cx + 10, cy + 15); g.lineTo(cx + 17, cy + 15); g.closePath()
  g.fillStyle = '#000'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke()
  const stream = c.captureStream(10)
  setInterval(() => { g.fillStyle = 'rgba(0,0,0,0.002)'; g.fillRect(0, H - 1, 1, 1) }, 100)
  return stream
}

import { memo, useEffect, useState } from 'react'
import { MANAGER_FILE_COUNT, MANAGER_REMOTE_BYTES } from '../../../shared/manager'
import type { ManagerFile } from '../../../shared/manager'
import { ATTACHMENT_LIMIT } from '../../../shared/channel-files'
import { asImage, canShow, dataUrl } from '../pictures'
import { Icon } from '../ui/Icon'
import { Preview } from './Preview'

export function fileProblem(files: readonly File[], remote: boolean): string | undefined {
  if (files.length > MANAGER_FILE_COUNT) return `Attach up to ${MANAGER_FILE_COUNT} files at once.`
  if (files.some((file) => !file.size)) return 'Choose a non-empty file.'
  if (files.reduce((total, file) => total + file.size, 0) > (remote ? MANAGER_REMOTE_BYTES : ATTACHMENT_LIMIT)) {
    return remote ? 'Attach up to 5 MiB per message on this connection.' : 'Attach up to 20 MiB per message.'
  }
  return undefined
}

export async function readFiles(files: readonly File[], remote: boolean): Promise<ManagerFile[]> {
  const problem = fileProblem(files, remote)
  if (problem !== undefined) throw new Error(problem)
  const uploads: ManagerFile[] = []
  let remaining = remote ? MANAGER_REMOTE_BYTES : ATTACHMENT_LIMIT
  for (const file of files) {
    const image = canShow(file)
    const part = image ? await asImage(file) : { media: file.type || 'application/octet-stream', data: (await dataUrl(file)).split(',')[1] ?? '' }
    if (!part?.data) throw new Error(`Could not attach ${file.name}. Try a smaller file.`)
    remaining -= part.data.length / 4 * 3 - (part.data.endsWith('==') ? 2 : part.data.endsWith('=') ? 1 : 0)
    if (remaining < 0) throw new Error('Attachments are too large to send together.')
    uploads.push({ name: file.name, ...part })
  }
  return uploads
}

const PendingFile = memo(function PendingFile({ file, disabled, remove }: { file: File; disabled: boolean; remove: () => void }) {
  const [url, setUrl] = useState<string>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!canShow(file)) return
    // The installed Chat window allows data URLs for images.
    let active = true
    void dataUrl(file).then((src) => { if (active) setUrl(src) }, () => undefined)
    return () => { active = false }
  }, [file])
  const title = `Remove ${file.name}`
  return <span className="pending-one manager-file">
    {url === undefined ? <span className="manager-file-name" title={file.name}><Icon name="file" size={16} /><span>{file.name}</span></span> :
      <button type="button" className="manager-file-preview" onClick={() => setOpen(true)}><img src={url} alt={file.name} /></button>}
    <button type="button" className="icon-button" disabled={disabled} aria-label={title} title={title} onClick={remove}><Icon name="close" size={11} /></button>
    {open && url !== undefined ? <Preview src={url} onClose={() => setOpen(false)} /> : null}
  </span>
})

export const ManagerFiles = memo(function ManagerFiles({ files, disabled, remove }: { files: readonly File[]; disabled: boolean; remove: (index: number) => void }) {
  return <div className="pending manager-files">{files.map((file, index) =>
    <PendingFile key={`${index}:${file.name}:${file.lastModified}:${file.size}`} file={file} disabled={disabled} remove={() => remove(index)} />)}
  </div>
})

import { MANAGER_FILE_COUNT } from '../shared/manager'
import type { ManagerFile } from '../shared/manager'
import { ATTACHMENT_LIMIT, attachmentFilename, attachmentImage } from '../shared/channel-files'

/** Validate the entire message before opening a new conversation or retaining any bytes. */
export function managerFiles(files: readonly ManagerFile[] = []) {
  if (!Array.isArray(files) || files.length > MANAGER_FILE_COUNT) throw new Error(`Attach at most ${MANAGER_FILE_COUNT} files.`)
  let remaining = ATTACHMENT_LIMIT
  return files.map((file: ManagerFile) => {
    if (!file || typeof file.name !== 'string' || typeof file.data !== 'string' || typeof file.media !== 'string' ||
      !file.name.trim() || file.name.length > 255 || file.media.length > 128 || /[\r\n]/.test(file.media)) throw new Error('Invalid attachment.')
    if (file.data.length > 4 * Math.ceil(remaining / 3)) throw new Error('Attachments exceed 20 MiB.')
    const bytes = Buffer.from(file.data, 'base64')
    if (bytes.length === 0 || bytes.length > remaining || bytes.toString('base64') !== file.data) throw new Error('Invalid or empty attachment.')
    remaining -= bytes.length
    const image = attachmentImage(bytes)
    return { bytes, name: attachmentFilename(file.name), media: image ?? file.media, image: image !== undefined }
  })
}

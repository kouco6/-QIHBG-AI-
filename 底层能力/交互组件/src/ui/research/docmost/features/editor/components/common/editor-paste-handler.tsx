import { uploadImageAction } from '../image/upload-image-action'
import { uploadVideoAction } from '../video/upload-video-action'
import { uploadAttachmentAction } from '../attachment/upload-attachment-action'
import { uploadPdfAction } from '../pdf/upload-pdf-action'

function upload(editor: any, file: File, pos: number, pageId: string) {
  if (file.type.startsWith('image/')) return uploadImageAction(file, editor, pos, pageId)
  if (file.type.startsWith('video/')) return uploadVideoAction(file, editor, pos, pageId)
  if (file.type === 'application/pdf') return uploadPdfAction(file, editor, pos, pageId)
  return uploadAttachmentAction(file, editor, pos, pageId, true)
}

/**
 * Excel / WPS / Numbers / Feishu attach a preview PNG screenshot in clipboardData.files
 * alongside text/html (<table>) and text/plain (TSV). Never hijack tabular copy-paste
 * as an image upload.
 */
function hasTabularClipboardPayload(clipboardData: DataTransfer | null): boolean {
  if (!clipboardData) return false
  const html = clipboardData.getData('text/html') || ''
  if (/<table[\s>]|<tr[\s>]|<td[\s>]|<th[\s>]/i.test(html)) return true
  const text = clipboardData.getData('text/plain') || ''
  if (text.includes('\t')) return true
  return false
}

export function handlePaste(editor: any, event: ClipboardEvent, pageId: string) {
  const files = Array.from(event.clipboardData?.files || [])
  if (!files.length) return false
  const allImages = files.every((f) => f.type.startsWith('image/'))
  if (allImages && hasTabularClipboardPayload(event.clipboardData)) {
    return false
  }
  event.preventDefault()
  for (const file of files) void upload(editor, file, editor.state.selection.from, pageId)
  return true
}

export function handleFileDrop(editor: any, event: DragEvent, pageId: string) {
  const files = Array.from(event.dataTransfer?.files || [])
  if (!files.length) return false
  event.preventDefault()
  const pos = editor.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? editor.state.selection.from
  for (const file of files) void upload(editor, file, pos, pageId)
  return true
}

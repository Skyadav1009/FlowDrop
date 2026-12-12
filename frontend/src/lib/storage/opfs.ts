export async function stagingDirectory() {
  if (!isSecureContext || !navigator.storage?.getDirectory) {
    throw new Error('Receiving requires secure browser storage. Open FlowDrop in desktop Chrome or Edge over HTTPS or localhost.')
  }
  return (await navigator.storage.getDirectory()).getDirectoryHandle('flowdrop', { create: true })
}

export async function hasStorage(size: number) {
  const { quota, usage } = await navigator.storage.estimate()
  if (quota !== undefined && usage !== undefined && size > quota - usage) {
    throw new Error('This file exceeds the available browser storage quota.')
  }
}

export async function stagedFile(key: string) {
  return (await (await stagingDirectory()).getFileHandle(key)).getFile()
}

export async function removeStage(key: string) {
  try {
    await (await stagingDirectory()).removeEntry(key)
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error
  }
}

type PickerWindow = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
}

export async function exportFile(name: string, key: string, usePicker: boolean) {
  const picker = (window as PickerWindow).showSaveFilePicker
  // Invoke the native save picker before awaiting anything that could consume user activation.
  const destination = usePicker && picker ? await picker.call(window, { suggestedName: name }) : undefined
  const file = await stagedFile(key)
  if (destination) {
    await file.stream().pipeTo(await destination.createWritable())
    return
  }
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

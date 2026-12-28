import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { corePlatform, dataDirectory } from '../core/platform'
import { modelDownload } from './model-download'

/**
 * whisper.cpp on this computer: the whisper-cli that ships inside the app, and
 * the model it hears with, fetched once on first use into userData.
 *
 * The model is written to a `.part` file, picked up from the byte it reached
 * after any failure, and only named as the model once its size and sha256 are
 * the ones Hugging Face lists for it.
 */

const NAME = 'ggml-large-v3-turbo-q5_0.bin'
const FROM = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${NAME}`
const SIZE = 574_041_195
const SHA256 = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'

const OS: Readonly<Partial<Record<NodeJS.Platform, string>>> = { darwin: 'mac', win32: 'win', linux: 'linux' }

/** The copy packed into the app; from the source, the one scripts/whisper.sh built, or else whatever the PATH has. */
export function whisperCli(): string {
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'
  const configured = corePlatform().whisper?.() ?? process.env['GECKIT_WHISPER_CLI']
  if (configured !== undefined) return configured
  const built = join(process.cwd(), 'whisper', 'bin', `${OS[process.platform] ?? process.platform}-${process.arch}`, exe)
  return existsSync(built) ? built : exe
}

const folder = (): string => join(dataDirectory(), 'whisper')
export const speechModelPath = (): string => join(folder(), NAME)

export const installedSpeechModel = (): string | undefined => existsSync(speechModelPath()) ? speechModelPath() : undefined

export const { status: speechModel, install: fetchSpeechModel, watch: onSpeechModel } = modelDownload(speechModelPath, FROM, SIZE, SHA256)

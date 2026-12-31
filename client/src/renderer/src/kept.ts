/**
 * What the phone keeps of a Mac between launches, in IndexedDB: the list, the
 * settings and the end of the conversations opened last, so the app opens on
 * them while the link is still being made. A phone that cannot keep anything
 * reads nothing and carries on.
 */

let opened: Promise<IDBDatabase | undefined> | undefined

const database = (): Promise<IDBDatabase | undefined> =>
  (opened ??= new Promise((done) => {
    try {
      const asked = indexedDB.open('geckit', 1)
      asked.onupgradeneeded = () => asked.result.createObjectStore('kept')
      asked.onsuccess = () => done(asked.result)
      asked.onerror = () => done(undefined)
    } catch {
      done(undefined)
    }
  }))

export async function readKept<T>(key: string): Promise<T | undefined> {
  const db = await database()
  if (db === undefined) return undefined
  return new Promise((done) => {
    const asked = db.transaction('kept').objectStore('kept').get(key)
    asked.onsuccess = () => done(asked.result as T | undefined)
    asked.onerror = () => done(undefined)
  })
}

export async function keep(key: string, value: unknown): Promise<void> {
  await keepEntries([[key, value]])
}

/** Save related entries together, including deletions. A failed write must also settle. */
export async function keepEntries(entries: readonly [string, unknown][]): Promise<boolean> {
  const db = await database()
  if (db === undefined) return false
  return new Promise<boolean>((done) => {
    let writing: IDBTransaction | undefined
    try {
      writing = db.transaction('kept', 'readwrite')
      writing.oncomplete = () => done(true)
      writing.onabort = () => done(false)
      const store = writing.objectStore('kept')
      for (const [key, value] of entries) {
        if (value === undefined) store.delete(key)
        else store.put(value, key)
      }
    } catch {
      try { writing?.abort() } catch { /* Already finished. */ }
      done(false)
    }
  })
}

// Test support: reads the sample .http files beside this one. Only tests import it.
import { readFileSync } from 'node:fs'

export function fixture(name: string): string {
  return readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
}

export const FIXTURES = ['rest-client.http', 'jetbrains.http', 'crlf.http', 'no-final-newline.http']

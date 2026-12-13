import { folderPath } from './preferences'
import { baseOf } from './vault'

export function templatePath(value: string) {
  const path = folderPath(value)
  if (path && !path.endsWith('.md')) throw new Error('Choose a Markdown template ending in .md.')
  return path
}

export function renderTemplate(source: string, path: string, date: Date, now = new Date()) {
  const title = baseOf(path).replace(/\.md$/i, '')
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  const format = (pattern: string, day = date) => {
    const tokens: Record<string, string> = {
      YYYY: pad(day.getFullYear(), 4), YY: pad(day.getFullYear() % 100),
      MM: pad(day.getMonth() + 1), DD: pad(day.getDate()),
      HH: pad(now.getHours()), mm: pad(now.getMinutes()), ss: pad(now.getSeconds()),
    }
    return pattern.replace(/YYYY|YY|MM|DD|HH|mm|ss/g, (token) => tokens[token])
  }
  const defaults = { date: 'YYYY-MM-DD', time: 'HH:mm' }
  return source
    .replace(/\{\{\s*(title|date|time)(?::([^{}]+))?\s*\}\}|<%\s*tp\.file\.title\s*%>|<%\s*tp\.date\.now\(\s*(?:(["'])([^"'\r\n]*)\3(?:\s*,\s*([+-]?\d+))?)?\s*\)\s*%>/g,
      (match, name: 'title' | 'date' | 'time' | undefined, pattern: string | undefined, _quote, templaterFormat: string | undefined, dayOffset: string | undefined) => {
        if (name === 'title' || match.includes('tp.file.title') && !name) return title
        if (name) return format(pattern?.trim() ?? defaults[name])
        const day = new Date(date)
        day.setDate(day.getDate() + Number(dayOffset ?? 0))
        return Number.isFinite(day.getTime()) ? format(templaterFormat ?? defaults.date, day) : match
      })
}

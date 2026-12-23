import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const directory = process.argv[2]
if (!directory) {
  console.error('Usage: npm run import:assignment -- /path/to/extracted/followup-agent-assignment')
  process.exit(1)
}

const [csv, playbookJson, repliesMarkdown] = await Promise.all(
  ['invoices.csv', 'playbook.json', 'sample_replies.md'].map(file => readFile(join(directory, file), 'utf8')),
)

// The supplied CSV has one record per line and uses standard CSV quoting.
const records = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1).map(line =>
  line.match(/(?:^|,)(?:"(?:[^"]|"")*"|[^,]*)/g).map(cell => cell.replace(/^,/, '').replace(/^"(.*)"$/, '$1').replace(/""/g, '"')),
)
const invoices = records.map(([customer, contactName, email, number, invoiceDate, dueDate, amount]) => ({
  customer, contactName, email, number, invoiceDate, dueDate, amount: Number(amount),
}))
const playbook = JSON.parse(playbookJson).steps.map(({ step, name, day }) => ({ id: String(step), label: name, day }))
const replies = [...repliesMarkdown.matchAll(/^\d+\. \*\*(.+?)\*\*\s*\r?\n((?:[^\S\r\n]*>[^\r\n]*(?:\r?\n|$))+)/gm)].map(([, heading, block]) => ({
  invoiceIds: heading.match(/INV-\d+/g) ?? [],
  body: block.trimEnd().split(/\r?\n/).map(line => line.replace(/^\s*> ?/, '')).join('\n'),
}))
const numbers = new Set(invoices.map(invoice => invoice.number))
if (!invoices.length || numbers.size !== invoices.length || invoices.some(invoice => !invoice.customer || !invoice.number || !Number.isFinite(invoice.amount) || invoice.amount <= 0) || !playbook.length || !replies.length || replies.some(reply => !reply.invoiceIds.length || reply.invoiceIds.some(id => !numbers.has(id)))) {
  throw new Error('Invalid invoice, reply, or playbook data. Check the assignment files.')
}
const output = new URL('../src/fixtures/assignment.local.json', import.meta.url)
await mkdir(new URL('.', output), { recursive: true })
await writeFile(output, JSON.stringify({ invoices, playbook, replies }, null, 2), { mode: 0o600 })
console.log(`Imported ${invoices.length} invoices, ${replies.length} sample replies, and ${playbook.length} stages into the ignored local fixture.`)

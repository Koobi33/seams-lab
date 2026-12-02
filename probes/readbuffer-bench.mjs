// Microbench of the stdio ReadBuffer pattern in @ai-sdk/mcp (copied from dist/mcp-stdio): one big JSON line in 64KB chunks.
class ReadBuffer {
  append(chunk) { this.buffer = this.buffer ? Buffer.concat([this.buffer, chunk]) : chunk; }
  readLine() { if (!this.buffer) return null; const i = this.buffer.indexOf("\n"); if (i === -1) return null; const l = this.buffer.toString("utf8", 0, i); this.buffer = this.buffer.subarray(i + 1); return l; }
}
for (const mb of [10, 20, 40, 80]) {
  const line = Buffer.from('{"x":"' + 'x'.repeat(mb * 1048576) + '"}\n');
  const rb = new ReadBuffer(); const t = Date.now();
  for (let o = 0; o < line.length; o += 65536) { rb.append(line.subarray(o, o + 65536)); rb.readLine(); }
  console.log(`${mb}MB ${Date.now() - t}ms`);
}

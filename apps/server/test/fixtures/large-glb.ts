export function largeGlb(totalBytes: number) {
  let binaryLength = totalBytes - 256
  let json = ''
  for (let attempt = 0; attempt < 8; attempt++) {
    const triangles = Math.floor(binaryLength / 72)
    const attributeBytes = triangles * 36
    const document = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: binaryLength }],
      bufferViews: [
        { buffer: 0, byteLength: attributeBytes },
        { buffer: 0, byteOffset: attributeBytes, byteLength: attributeBytes },
      ],
      accessors: [{
        bufferView: 0,
        componentType: 5126,
        count: 3 * triangles,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [Math.min(triangles, 1024), Math.ceil(triangles / 1024), 0],
      }, { bufferView: 1, componentType: 5126, count: 3 * triangles, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 } }] }],
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
    }
    json = JSON.stringify(document)
    json = json.padEnd(4 * Math.ceil(Buffer.byteLength(json) / 4))
    const next = totalBytes - 20 - Buffer.byteLength(json) - 8
    if (next === binaryLength) break
    binaryLength = next
  }
  const jsonBytes = Buffer.from(json)
  const glb = Buffer.alloc(totalBytes)
  glb.writeUInt32LE(0x46546c67, 0)
  glb.writeUInt32LE(2, 4)
  glb.writeUInt32LE(totalBytes, 8)
  glb.writeUInt32LE(jsonBytes.length, 12)
  glb.writeUInt32LE(0x4e4f534a, 16)
  jsonBytes.copy(glb, 20)
  const binaryHeader = 20 + jsonBytes.length
  glb.writeUInt32LE(binaryLength, binaryHeader)
  glb.writeUInt32LE(0x004e4942, binaryHeader + 4)
  const positions = binaryHeader + 8
  const triangleCount = Math.floor(binaryLength / 72)
  const vertices = new Float32Array(glb.buffer, glb.byteOffset + positions, triangleCount * 9)
  const normals = new Float32Array(glb.buffer, vertices.byteOffset + vertices.byteLength, vertices.length)
  for (let i = 2; i < normals.length; i += 3) normals[i] = 1
  for (let i = 0; i < triangleCount; i++) {
    const x = i % 1024
    const y = Math.floor(i / 1024)
    const offset = i * 9
    vertices[offset] = x
    vertices[offset + 1] = y
    vertices[offset + 3] = x + 1
    vertices[offset + 4] = y
    vertices[offset + 6] = x
    vertices[offset + 7] = y + 1
  }
  return { glb, vertexCount: triangleCount * 3 }
}

import { parentPort, workerData } from 'node:worker_threads'
import { extractReplay, type ReplayJob } from './replayExtract'

// workerData 只来自主进程查过资料库的 ReplayJob，不接受渲染进程的路径或动态模块。
const port = parentPort
if (!port) throw new Error('复盘解析只能在线程中运行')
void extractReplay(workerData as ReplayJob).then(
  trace => port.postMessage(trace),
  () => port.postMessage(null)
)

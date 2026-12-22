declare module "*?raw" {
  const source: string;
  export default source;
}
declare module "*?worker&inline" {
  const RenderWorker: new (options?: WorkerOptions) => Worker;
  export default RenderWorker;
}

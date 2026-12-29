import {parseRawCsvTable, type CsvDelimiter, type ParsedCsvTable} from '@/src/lib/inventory/csvImporter';

interface WorkerRequest {
  id: number;
  csvText: string;
  delimiter?: CsvDelimiter;
}

interface WorkerResponse {
  id: number;
  result?: ParsedCsvTable;
  error?: string;
}

// Worker runtime handler
if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (event: MessageEvent<WorkerRequest>) => {
    const {id, csvText, delimiter} = event.data;
    try {
      const result = parseRawCsvTable(csvText, delimiter ? {delimiter} : undefined);
      const response: WorkerResponse = {id, result};
      self.postMessage(response);
    } catch (err) {
      const response: WorkerResponse = {
        id,
        error: err instanceof Error ? err.message : 'CSV parse failed',
      };
      self.postMessage(response);
    }
  };
}

let nextRequestId = 1;

/**
 * Offloads CSV parsing to a Web Worker when available so large 20,000+ row files
 * keep the UI responsive, with synchronous fallback in non-worker environments.
 */
export async function parseCsvAsync(
  csvText: string,
  options?: {delimiter?: CsvDelimiter},
): Promise<ParsedCsvTable> {
  if (typeof Worker === 'undefined') {
    return parseRawCsvTable(csvText, options);
  }

  return new Promise<ParsedCsvTable>((resolve, reject) => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./csvParserWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      resolve(parseRawCsvTable(csvText, options));
      return;
    }

    const requestId = nextRequestId;
    nextRequestId += 1;

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if (event.data.id !== requestId) return;
      worker?.terminate();
      if (event.data.error) {
        reject(new Error(event.data.error));
      } else if (event.data.result) {
        resolve(event.data.result);
      } else {
        resolve(parseRawCsvTable(csvText, options));
      }
    };

    worker.onerror = () => {
      worker?.terminate();
      // Fall back cleanly to synchronous parse if worker fails to load
      resolve(parseRawCsvTable(csvText, options));
    };

    const payload: WorkerRequest = {
      id: requestId,
      csvText,
      delimiter: options?.delimiter,
    };
    worker.postMessage(payload);
  });
}

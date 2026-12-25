/**
 * Plugin Entry Point
 * Exports the TablePlugin class as default export
 */
import TablePlugin from './TablePlugin.js';

interface YasguiGlobal {
  Yasr?: {
    registerPlugin(name: string, plugin: unknown): void;
    plugins?: Record<string, unknown>;
  };
}

// Auto-register plugin if Yasgui is available (UMD global)
const globalYasgui =
  typeof window !== 'undefined' ? (window as unknown as { Yasgui?: YasguiGlobal }).Yasgui : undefined;
if (globalYasgui && globalYasgui.Yasr) {
  const yasrGlobal = globalYasgui.Yasr;
  // Legacy yasgui (@zazuko/yasgui, @triply/yasgui) has its own "table" plugin.
  // Take its place instead of adding a second tab with the same label.
  if (yasrGlobal.plugins && 'table' in yasrGlobal.plugins && !('Table' in yasrGlobal.plugins)) {
    yasrGlobal.registerPlugin('table', TablePlugin);
  } else {
    yasrGlobal.registerPlugin('Table', TablePlugin);
  }
}

export default TablePlugin;

// Export types for consumers
export type {
  TabulatorPluginConfig,
  DisplayConfiguration,
  UriDisplayMode,
  Yasr,
  PluginQueryOptions,
  YasrHostApi,
  HostDescribeOptions,
  HostDescribeDirection,
} from './types/config';

export type { SparqlResults, SparqlBinding, ResultRow } from './types/sparql';

export type { TableRow, TableColumn, SelectionRange } from './types/table';

export type { DescribeTriple, DescribeParseResult } from './parsers/describe-parser';

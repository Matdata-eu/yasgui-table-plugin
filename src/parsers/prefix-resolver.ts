/**
 * Prefix Resolver
 * Handles URI abbreviation and expansion using prefix maps
 */

import { PrefixMap } from '../types/config';

// Common prefixes
const COMMON_PREFIXES: PrefixMap = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  foaf: 'http://xmlns.com/foaf/0.1/',
  dc: 'http://purl.org/dc/elements/1.1/',
  dcterms: 'http://purl.org/dc/terms/',
  skos: 'http://www.w3.org/2004/02/skos/core#',
};

export class PrefixResolver {
  private prefixMap: PrefixMap;

  constructor(customPrefixes?: PrefixMap) {
    this.prefixMap = { ...COMMON_PREFIXES, ...customPrefixes };
  }

  /**
   * Abbreviate URI using known prefixes. The longest matching namespace
   * wins, so overlapping namespaces get the most specific prefix. Without a
   * matching prefix only the http(s):// scheme is dropped: keeping just the
   * last path segment made different IRIs look the same (e.g. every SPARQL
   * endpoint read "sparql").
   */
  abbreviate(uri: string): string {
    let best: [string, string] | null = null;
    for (const [prefix, namespace] of Object.entries(this.prefixMap)) {
      if (namespace && uri.startsWith(namespace) && (!best || namespace.length > best[1].length)) {
        best = [prefix, namespace];
      }
    }
    if (best) {
      return `${best[0]}:${uri.substring(best[1].length)}`;
    }

    const withoutScheme = uri.replace(/^https?:\/\//i, '');
    return withoutScheme || uri;
  }

  /**
   * Expand abbreviated URI to full URI
   */
  expand(abbreviated: string): string {
    const colonIndex = abbreviated.indexOf(':');
    if (colonIndex > 0) {
      const prefix = abbreviated.substring(0, colonIndex);
      const localName = abbreviated.substring(colonIndex + 1);

      if (this.prefixMap[prefix]) {
        return this.prefixMap[prefix] + localName;
      }
    }

    return abbreviated;
  }

  /**
   * Add custom prefix
   */
  addPrefix(prefix: string, namespace: string): void {
    this.prefixMap[prefix] = namespace;
  }

  /**
   * Get all prefixes
   */
  getPrefixes(): PrefixMap {
    return { ...this.prefixMap };
  }
}

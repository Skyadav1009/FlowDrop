import { createContext } from 'react'

// Retain File handles through client-side navigation. Reloading requires reselection.
export const SourceContext = createContext(new Map<string, File>())

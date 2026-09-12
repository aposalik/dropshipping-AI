declare module 'react-simple-maps' {
  import { ComponentType, ReactNode } from 'react';
  export const ComposableMap: ComponentType<any>;
  export const Geographies: ComponentType<{ geography: string; children: (args: { geographies: any[] }) => ReactNode }>;
  export const Geography: ComponentType<any>;
  export const ZoomableGroup: ComponentType<any>;
}

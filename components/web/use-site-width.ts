import { useSyncExternalStore } from 'react';
import { useWindowDimensions } from 'react-native';

// Expo exports one HTML tree for all screen sizes. Match it on the first
// browser render, then let React Native track the actual viewport width.
const subscribe = () => () => {};
const client = () => true;
const server = () => false;
export function useHydrated() {
  return useSyncExternalStore(subscribe, client, server);
}

export function useSiteWidth() {
  const { width } = useWindowDimensions();
  return useHydrated() ? width : 0;
}

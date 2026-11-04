// Must stay first: Expo Router loads layout files before the root layout runs, so crypto for
// request ids is installed here, before any app module can make one.
import './src/lib/crypto-polyfill';
import 'expo-router/entry';

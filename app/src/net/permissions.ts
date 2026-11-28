import { PermissionsAndroid, Platform, type Permission } from 'react-native';

/** Android 12+ needs runtime grants for Bluetooth/nearby Wi-Fi; iOS prompts on first use. */
export async function requestNearbyPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const P = PermissionsAndroid.PERMISSIONS;
  const v = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10);
  const wanted: Permission[] = [P.ACCESS_FINE_LOCATION];
  if (v >= 31) wanted.push(P.BLUETOOTH_SCAN, P.BLUETOOTH_CONNECT, P.BLUETOOTH_ADVERTISE);
  if (v >= 33) wanted.push(P.NEARBY_WIFI_DEVICES);
  const res = await PermissionsAndroid.requestMultiple(wanted);
  return Object.values(res).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

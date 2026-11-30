import 'react-native-get-random-values';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { registerBuzzBackground, scheduleTestBuzz } from './src/buzzBackground';

// Development builds only: lets the debugger ring a test buzz on this phone without touching the screen.
if (__DEV__) {
  global.__scheduleTestBuzz = scheduleTestBuzz;
}

// A buzz that arrives with the app closed or in the background has to be handled before any screen is drawn.
registerBuzzBackground();

AppRegistry.registerComponent(appName, () => App);

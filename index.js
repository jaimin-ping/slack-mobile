import 'react-native-get-random-values';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { registerBuzzBackground } from './src/buzzBackground';

// A push that arrives with the app closed or in the background has to be handled before any screen is drawn.
registerBuzzBackground();

AppRegistry.registerComponent(appName, () => App);

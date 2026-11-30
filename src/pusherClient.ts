import PusherImport from 'pusher-js/react-native';

type PusherConstructor = typeof PusherImport;

// pusher-js 8's React Native bundle sets `module.exports.Pusher = <class>`, so through Metro the import is an
// object holding the class, not the class itself. Take whichever of `.Pusher`, `.default` or the import
// itself is the constructor, so `new Pusher(...)` works whichever way the bundler hands it over.
const exported = PusherImport as unknown as PusherConstructor & { Pusher?: PusherConstructor; default?: PusherConstructor };

const Pusher: PusherConstructor = exported.Pusher ?? exported.default ?? exported;

// Same name for the type, so `let client: Pusher | null` keeps reading naturally.
type Pusher = InstanceType<PusherConstructor>;

export default Pusher;

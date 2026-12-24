const firebaseConfig = {
    apiKey: "AIzaSyDz5RViglOkVjgtYCglBb1jQkab_ncPH44",
    authDomain: "gen-lang-client-0478287028.firebaseapp.com",
    projectId: "gen-lang-client-0478287028",
    storageBucket: "gen-lang-client-0478287028.firebasestorage.app",
    messagingSenderId: "705765808153",
    appId: "1:705765808153:web:3364b9cc4dab41a730b288"
};

const localEmulatorRequested = new URLSearchParams(window.location.search).get('firebaseEmulator') === '1';
const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);
const useFirebaseEmulator = localEmulatorRequested && isLocalHost;
const activeFirebaseConfig = useFirebaseEmulator
    ? { ...firebaseConfig, projectId: 'demo-sv-local', authDomain: 'demo-sv-local.firebaseapp.com' }
    : firebaseConfig;

firebase.initializeApp(activeFirebaseConfig);

const auth = firebase.auth();
const db = firebase.firestore();
if (useFirebaseEmulator) {
    auth.useEmulator('http://127.0.0.1:9099');
    db.useEmulator('127.0.0.1', 8080);
}

// Hacer globales si es necesario
window.auth = auth;
window.db = db;
window.useFirebaseEmulator = useFirebaseEmulator;

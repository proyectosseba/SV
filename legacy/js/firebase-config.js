const firebaseConfig = {
    apiKey: "AIzaSyDz5RViglOkVjgtYCglBb1jQkab_ncPH44",
    authDomain: "gen-lang-client-0478287028.firebaseapp.com",
    projectId: "gen-lang-client-0478287028",
    storageBucket: "gen-lang-client-0478287028.firebasestorage.app",
    messagingSenderId: "705765808153",
    appId: "1:705765808153:web:3364b9cc4dab41a730b288"
};

firebase.initializeApp(firebaseConfig);

const auth = firebase.auth();
const db = firebase.firestore();

// Hacer globales si es necesario
window.auth = auth;
window.db = db;

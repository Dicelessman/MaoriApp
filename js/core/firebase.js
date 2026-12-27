/**
 * Firebase Configuration and Initialization
 * @module core/firebase
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import { getFirestore, initializeFirestore, collection, doc, getDocs, addDoc, setDoc, deleteDoc, updateDoc, getDoc, query, limit, startAfter, orderBy, where, Timestamp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence, browserLocalPersistence, updatePassword } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import { getMessaging, getToken, onMessage } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-messaging.js";

// Init Config
const defaultFirebaseConfig = {
    apiKey: "AIzaSyAoa8Rrlplr001PitiFrqBkrbEWL3TWrL4",
    authDomain: "presenziariomaori.firebaseapp.com",
    projectId: "presenziariomaori",
    storageBucket: "presenziariomaori.firebasestorage.app",
    messagingSenderId: "556210165397",
    appId: "1:556210165397:web:4f434e78fb97f02d116d9c"
};

const winConfig = typeof window !== 'undefined' ? window.__FIREBASE_CONFIG__ : null;
const firebaseConfig = (winConfig && winConfig.apiKey) ? winConfig : defaultFirebaseConfig;

// Initialize Firebase
const app = initializeApp(firebaseConfig);
let db;
try {
    db = initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true
    });
} catch (e) {
    db = getFirestore(app);
}
const auth = getAuth(app);
if (typeof window !== 'undefined') {
    window.MAORI_AUTH = auth;
}

// Initialize FCM only in browser and if service worker is supported
let messaging = null;
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    try {
        messaging = getMessaging(app);
    } catch (e) {
        console.warn('FCM initialization failed:', e);
    }
}

// Collections references helper
const cols = {
    scouts: collection(db, 'scouts'),
    staff: collection(db, 'staff'),
    activities: collection(db, 'activities'),
    presences: collection(db, 'presences'),
    auditLogs: collection(db, 'auditLogs'),
};

export {
    app,
    db,
    auth,
    messaging,
    cols,
    // Re-export specific Firebase functions used by adapters
    collection, doc, getDocs, addDoc, setDoc, deleteDoc, updateDoc,
    getDoc, query, limit, startAfter, orderBy, where, Timestamp,
    signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence, browserLocalPersistence, updatePassword,
    getToken, onMessage
};

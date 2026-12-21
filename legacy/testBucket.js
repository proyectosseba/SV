const { initializeApp, cert } = require('firebase-admin/app');
const { getStorage } = require('firebase-admin/storage');
const serviceAccount = require('./serviceAccountKey.json');

async function testBucket(bucketName) {
    try {
        console.log('Testing bucket:', bucketName);
        const app = initializeApp({
            credential: cert(serviceAccount),
            storageBucket: bucketName
        }, bucketName);
        
        const bucket = getStorage(app).bucket();
        const file = bucket.file('test.txt');
        await file.save('hello world', {
            metadata: { contentType: 'text/plain' }
        });
        console.log('SUCCESS for bucket:', bucketName);
    } catch (e) {
        console.error('FAILED for bucket:', bucketName, e.message);
    }
}

async function run() {
    await testBucket('gen-lang-client-0478287028.appspot.com');
    await testBucket('gen-lang-client-0478287028.firebasestorage.app');
    process.exit(0);
}
run();

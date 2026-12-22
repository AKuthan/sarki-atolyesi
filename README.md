# Şarkı Atölyesi

Kendi yazdığın sözleri, kendi klonlanmış sesinle söylenen şarkılara çevirir. ElevenLabs ile çalışır.

Nasıl çalışır:

1. Sözlerden ve tarzdan vokalli bir şarkı bestelenir.
2. Şarkı, vokal ve müzik olarak ikiye ayrılır.
3. Vokal, melodisi korunarak senin klonlanmış sesine çevrilir.
4. Senin vokalin müziğin üzerine yeniden karıştırılır.

## Gerekenler

- Node.js 18 veya üstü
- [ffmpeg](https://ffmpeg.org/) (komut satırından çalışır olmalı)
- Bir ElevenLabs hesabı. Ses klonlama ve vokal ayırma ücretli plan isteyebilir.

## Kurulum

```
npm install
npx -y @elevenlabs/cli@latest onboard init
```

İkinci komut tarayıcıda oturum açtırır ve API anahtarını `.env` dosyasına yazar. Anahtarın şu izinleri olmalı: Voices (Write), Music, Voice Changer ve Audio Isolation.

## Sesini klonla

1–2 dakikalık, müziksiz ve temiz bir kayıt hazırla; konuşma ve şarkı söyleme kayıtlarını birlikte vermek daha iyi sonuç verir.

```
node clone-voice.js "konusma.m4a" "sarki.m4a"
```

Ses kimliği `voice.json` dosyasına yazılır.

## Arayüz

```
npm start
```

Sonra tarayıcıda `http://localhost:4310` adresini aç. Buradan sözleri bölüm bölüm yazar, tarzı seçer, 1–3 deneme üretir, şarkıları dinler ve ses–müzik dengesini ayarlarsın. Şarkılar `songs/` klasöründe saklanır.

Sunucu yalnızca bu bilgisayardan erişilebilir ve API anahtarı sayfaya hiç gönderilmez.

## Komut satırı

```
node make-song.js "Yaz akşamı hakkında neşeli bir pop şarkısı" 60
node make-song.js song.example.json
node make-song.js --revoice
```

- İlki sözleri ElevenLabs'e yazdırır (süre saniye cinsinden, 3–300).
- İkincisi kendi sözlerini bir şarkı dosyasından okur; `song.example.json` örnek olarak durur.
- Üçüncüsü son şarkıyı yeniden bestelemeden, yalnızca sesi ve karışımı baştan yapar.

Sonuç `output/song.mp3` olur.

## Bilmen gerekenler

- Her üretim ElevenLabs kredisi harcar; yalnızca ses–müzik dengesini değiştirmek ücretsizdir.
- ElevenLabs belirli sanatçıları, grupları ve telifli sözleri kabul etmez.
- Bir şarkı en çok 5 dakika olabilir.
- Klonlanmış ses tiz ve uzun notalarda bozulabilir; arayüzdeki "Rahat, alçak perdede söylet" seçeneği bunu azaltır.
- `.env`, `voice.json`, kendi şarkı dosyaların ve üretilen sesler depoya eklenmez.
- Yalnızca kendi sesini ya da açık izni olan birinin sesini klonla.

## Dosyalar

| Dosya | Görevi |
| --- | --- |
| `elevenlabs.js` | `.env` dosyasını yükler ve ElevenLabs istemcisini oluşturur |
| `clone-voice.js` | Kayıtlardan sesi klonlar |
| `pipeline.js` | Şarkı adımları: besteleme, ayırma, ses çevirme, karıştırma |
| `make-song.js` | Komut satırı aracı |
| `server.js` | Arayüzün yerel sunucusu |
| `ui.html` | Arayüz sayfası |

# openai-transcription-normalizer

A simple proxy to convert/normalize audio files to 16-bit WAV before being passed to an OpenAI
[`/v1/audio/transcriptions`](https://developers.openai.com/api/docs/guides/speech-to-text)-compatible endpoint.

# Background

Some OpenAI `/v1/audio/transcriptions`-compatible servers such as [audio.cpp](https://github.com/0xShug0/audio.cpp) may
have strict limitations on acceptable audio formats -- usually, 16-bit WAV. Uploading videos, MP3 files, FLAC files,
etc. will therefore require conversion before the server can accept them. This proxy handles that situation by
transparently converting any received input through [ffmpeg](https://www.ffmpeg.org/) before passing it along to its
destination.

# Usage

This proxy is provided as a [Docker](https://www.docker.com/) container, exposing port `8000` by default:

```shell
docker run -d -p 8000:8000 -e BACKEND_URL=http://<host>:<port> ghcr.io/handcraftedbits/openai-transcription-normalizer:latest
```

The proxy will listen on `http://localhost:8000/v1/audio/transcriptions`. Note that `<host>` and `<port>` are the host
and port, respectively, of the OpenAI `/v1/audio/transcriptions`-compatible server being proxied.

## Environment Variables

* `BACKEND_URL` (required): the URL, **not including** `/v1/audio/transcriptions` of the server to proxy.
* `PORT`: the port the proxy should listen on. Default: `8000`.
* `REQUEST_TIMEOUT`: the time, in milliseconds, after which a request will timeout. Default: `600000` (`10` minutes).

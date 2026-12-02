# Render report

Files in final/ (all rendered by video/v2/compose.py on 2026-12-02):
- AgentPassport-Guide-Track-TTS-Subtitled.mp4: H.264 High, yuv420p (tv range, bt709), 1920x1080, 30 fps, AAC 48 kHz stereo, 112.9 s, 17.1 MB. Loudness -15.3 LUFS integrated, LRA 3.4, sample peak -1.5 dBFS (ffmpeg ebur128).
- AgentPassport-Music-Subtitles-No-Narration.mp4: same, 17.2 MB, -15.0 LUFS, sample peak -0.6 dBFS (above the -1 dBTP target, to fix when the real-voice mix is built).
- AgentPassport-Clean-Master.mp4: no subtitles, no narration, 16.3 MB.
- AgentPassport-English.srt / .vtt, AgentPassport-Arabic.srt, AgentPassport-Thumbnail.png / .jpg (1920x1080).
Not produced: 4K master (not needed, no extra cost); separate recordings/human-approval.mp4, credential-revocation.mp4, developer-integration.mp4 (the approval and revocation parts are inside real-agent-execution.mp4 with marks in its .marks.json; the code scene is work/mg/s7.mp4).
Fast-start: moov atom at the front (-movflags +faststart).
Pipeline: rec-*.mjs (Chrome screencast of production), render-mg.mjs (frame-stepped HTML to mp4), compose.py (clips, subtitles, audio, mux).

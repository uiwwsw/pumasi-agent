// A signed-in person's card: what GitHub already shows about them, and how their help went here.
import React, { useEffect, useState } from "react";
import { ExternalLink, ThumbsDown, ThumbsUp } from "lucide-react";
import { t } from "./i18n";
import type { PumasiProfile } from "./routing";

export function ProfileCard({ login }: { login: string }) {
  const [profile, setProfile] = useState<PumasiProfile | null>(null);
  const [error, setError] = useState("");
  // A picture that does not load leaves the first letter in its place.
  const [noPicture, setNoPicture] = useState(false);
  useEffect(() => {
    let live = true;
    setProfile(null);
    setError("");
    const bridge = window.auroraAI?.pumasi;
    if (!bridge?.profile) {
      setError(t("이 화면에서는 프로필을 볼 수 없습니다."));
      return;
    }
    bridge
      .profile(login)
      .then((p) => live && setProfile(p))
      .catch(() => live && setError(t("프로필을 불러오지 못했습니다. 로그인하지 않은 사람은 프로필이 없습니다.")));
    return () => {
      live = false;
    };
  }, [login]);
  return (
    <section className="profile-card" aria-label={t("@{name}님의 프로필", { name: login })}>
      <div className="profile-head">
        {profile?.avatar && !noPicture ? (
          <img
            src={`${profile.avatar}${profile.avatar.includes("?") ? "&" : "?"}s=96`}
            alt=""
            width={56}
            height={56}
            onError={() => setNoPicture(true)}
          />
        ) : (
          <span className="profile-initial" aria-hidden="true">
            {login.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div>
          <strong>{profile?.name || login}</strong>
          <span>@{login}</span>
        </div>
      </div>
      {error && <p className="small-copy">{error}</p>}
      {profile?.bio && <p className="profile-bio">{profile.bio}</p>}
      {profile && (
        <dl className="profile-numbers">
          <div>
            <dt>{t("푸마시 해 준 횟수")}</dt>
            <dd>{profile.helped.toLocaleString()}</dd>
          </div>
          <div>
            <dt>{t("받은 평가")}</dt>
            <dd>
              <ThumbsUp size={14} aria-label={t("좋아요")} /> {profile.likes.toLocaleString()}
              <ThumbsDown size={14} aria-label={t("싫어요")} /> {profile.dislikes.toLocaleString()}
            </dd>
          </div>
          {profile.repos !== undefined && (
            <div>
              <dt>{t("GitHub 공개 저장소")}</dt>
              <dd>{profile.repos.toLocaleString()}</dd>
            </div>
          )}
        </dl>
      )}
      <a className="profile-link" href={`https://github.com/${encodeURIComponent(login)}`} target="_blank" rel="noreferrer">
        <ExternalLink size={14} />
        {t("GitHub에서 보기")}
      </a>
    </section>
  );
}

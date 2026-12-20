import React from 'react';

export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <head>
        <meta charSet="utf-8" />
        <meta
          name="google-site-verification"
          content="vZC28A2FFsqExCxmiQ0tZmpJ4zaxdkk_WF72Nv7IVE0"
        />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, shrink-to-fit=no"
        />
        {/*
          html/body не могут быть the scrolling element здесь: expo-router
          оборачивает каждый экран Stack'а в свой контейнер с overflow:hidden
          (нужен для анимации перехода между экранами), который стоит ВЫШЕ
          контента страницы в DOM — что бы мы ни делали с html/body/#root,
          всё, что не влезает в этот контейнер, просто обрезается и никаким
          скроллом не достаётся. Поэтому скроллит именно scrollArea из
          SiteShell (components/web/site-shell.tsx) — она включает и шапку,
          и контент страницы, поэтому шапка прокручивается вместе со
          страницей, а не остаётся зафиксированной сверху — просто прячем
          скроллбар визуально (scrollbar-width/::-webkit-scrollbar), сам
          скролл при этом остаётся полностью рабочим (колесо, клавиши, тач,
          драг).
        */}
        <script dangerouslySetInnerHTML={{
          __html: `
            (function (m, e, t, r, i) {
              m[i] = m[i] || function () { (m[i].a = m[i].a || []).push(arguments); };
              m[i].l = m[i].l || Date.now();
              for (var j = 0; j < e.scripts.length; j++) {
                if (e.scripts[j].src === r) return;
              }
              var script = e.createElement(t);
              script.async = true;
              script.src = r;
              e.head.appendChild(script);
            })(window, document, 'script', 'https://mc.yandex.ru/metrika/tag.js?id=114908659', 'ym');

            ym(114908659, 'init', {
              ssr: true,
              webvisor: true,
              clickmap: true,
              ecommerce: 'dataLayer',
              referrer: document.referrer,
              url: location.href,
              accurateTrackBounce: true,
              trackLinks: true
            });
          `,
        }} />
        <style dangerouslySetInnerHTML={{
          __html: `
            html, body, #root { height: 100%; background-color: #ffffff; margin: 0; padding: 0; overflow: hidden; }
            #root { display: flex; }
            [data-site-content="true"] { scrollbar-width: none; -ms-overflow-style: none; }
            [data-site-content="true"]::-webkit-scrollbar { display: none; width: 0; height: 0; }
            [data-profile-form-scroll="true"] { overflow-y: scroll; scrollbar-width: auto; scrollbar-color: #9ba3ab #f0f1f2; scrollbar-gutter: stable; }
            [data-profile-form-scroll="true"]::-webkit-scrollbar { width: 10px; }
            [data-profile-form-scroll="true"]::-webkit-scrollbar-track { background: #f0f1f2; }
            [data-profile-form-scroll="true"]::-webkit-scrollbar-thumb { background: #9ba3ab; border: 2px solid #f0f1f2; border-radius: 8px; }
            [data-site-page="true"] > div:has([data-site-footer="true"]),
            [data-site-page="true"] div:has(> [data-site-footer="true"]) { flex-grow: 1; }
            [data-site-footer="true"] { flex-shrink: 0; }
            /* Чб со снятием фильтра по наведению — только для карточек в
               сетках/списках (сетка наставников на /explore, см.
               dataSet в explore/index.web.tsx — единственное место,
               которое теперь ставит data-mentor-avatar). На тач-устройствах
               реального hover нет, поэтому там фото остаётся чб всегда —
               это и нужно на /explore. Фото наставника на ЕГО СОБСТВЕННОЙ
               странице (explore/[id].web.tsx) и в карточке наставника на
               странице события (events/[id].web.tsx) этот атрибут больше
               не ставят вовсе — те всегда цветные, независимо от
               устройства (раньше были обёрнуты в @media(hover:hover) ради
               мобильных, но этим заодно гасили чб и в сетке /explore на
               мобильном, где оно, наоборот, нужно). */
            [data-mentor-avatar="true"] { filter: grayscale(100%); transition: filter 0.2s ease; }
            @media (hover: hover) and (pointer: fine) {
              [data-mentor-avatar="true"]:hover { filter: none; }
            }
            /* Текстовые ссылки (имя автора статьи, теги, инлайн-ссылки в
               тексте статьи — см. dataSet в journal/[slug].web.tsx,
               tag-list.tsx, lib/markdown-inline.tsx) — только подчёркивание
               при наведении, без затемнения (opacity), в отличие от общего
               правила hover-dim в app/_layout.tsx. !important обязателен:
               этот <style> в <head> идёт РАНЬШЕ #hover-dim-style (тот
               добавляется в рантайме после монтирования), без !important
               более поздняя по DOM-порядку .cursorClass:hover{opacity:.5}
               выигрывала бы при равной специфичности. Не переиспользуем
               общий механизм детекции "красного" цвета из _layout.tsx — он
               ищет CSS-класс с нужным цветом через :has(), а
               react-native-web для ВЛОЖЕННОГО Text (Text внутри другого
               Text, ровно наш случай — ссылка внутри абзаца) применяет
               color/textDecoration инлайн-стилем, а не классом, так что
               :has(.класс) там в принципе никогда не совпадёт. */
            @media (hover: hover) and (pointer: fine) {
              [data-text-link="true"]:hover {
                opacity: 1 !important;
                text-decoration: underline !important;
                text-underline-offset: 3px;
              }
            }
          `
        }} />
      </head>
      <body>
        <noscript>
          <div>
            <img
              src="https://mc.yandex.ru/watch/114908659"
              style={{ position: 'absolute', left: '-9999px' }}
              alt=""
            />
          </div>
        </noscript>
        {children}
      </body>
    </html>
  );
}

/** A trimmed Jake's Resume template with invented content, for tests. */
export const RESUME_TEX = String.raw`\documentclass[letterpaper,10pt]{article}
\newcommand{\resumeItem}[1]{\item\small{#1}}
\newcommand{\resumeSubheading}[4]{\item #1 #2 #3 #4}
\newcommand{\resumeProjectHeading}[2]{\item #1 #2}
\newcommand{\resumeItemListStart}{\begin{itemize}}
\newcommand{\resumeItemListEnd}{\end{itemize}}
\begin{document}
\begin{center}{\Huge \textbf{Jane Doe}} \\ jane@example.com $|$ +1 555 0100\end{center}

\section{Summary}
  \small{Backend engineer with 3+ years building APIs in \textbf{Go} and Node.js. 50\% faster.}
\vspace{-10pt}

\section{Experience}
  \begin{itemize}
    \resumeSubheading
      {Software Engineer}{Jan 2023 -- Present}
      {Acme Corp}{Remote}
      \resumeItemListStart
        \resumeItem{Built a billing API in Go serving 1,200 requests per second.}
        \resumeItem{Cut deploy time by 40\% with GitHub Actions.}
        \resumeItem{Mentored two interns.}
      \resumeItemListEnd
  \end{itemize}

\section{Projects}
  \begin{itemize}
    \resumeProjectHeading
      {\textbf{Gizmo} $|$ \emph{React, Redis}}{2024}
      \resumeItemListStart
        \resumeItem{Shipped a caching layer with Redis.}
      \resumeItemListEnd
  \end{itemize}

\section{Technical Skills}
 \begin{itemize}
    \small{\item{
     \textbf{Languages}: Go, TypeScript, SQL \\
     \textbf{Tools}: Docker, Redis \\
    }}
 \end{itemize}

\section{Education}
  \begin{itemize}
    \resumeSubheading
      {State University}{2019 -- 2023}
      {B.S. Computer Science}{Springfield}
  \end{itemize}
\end{document}
`

export const COVER_TEX = String.raw`\documentclass[11pt]{letter}
\begin{document}
\begin{letter}{Hiring Team \\ OldCo}
\opening{Dear Hiring Team,}

I am excited to apply to OldCo.

I build reliable systems.

\closing{Sincerely,}
Jane Doe
\end{letter}
\end{document}
`

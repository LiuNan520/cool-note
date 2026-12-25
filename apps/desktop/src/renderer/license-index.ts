export function licenseIndex(input:string) {
  const [title,...lines]=input.trim().split(/\r?\n/)
  const items=lines.filter(Boolean).map(line=>{
    const [name,...info]=line.split(/ {2,}/)
    // The index contains source URLs as well as relative paths. Only a local
    // notice listed under licenses/ can be opened, never a repository URL.
    const files=info.filter(field=>/^(?:[@a-z0-9_.+-]+\/)?[a-z0-9_.-]*(?:licen[sc]e|copying|notices?|session-connect)[a-z0-9_.-]*$/i.test(field)
      && !field.startsWith('.') && !field.includes('..'))
    return {name,files,description:info.filter(field=>!files.includes(field)).join(' · ')}
  })
  return {title,items}
}

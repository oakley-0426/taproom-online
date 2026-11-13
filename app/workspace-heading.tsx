export default function WorkspaceHeading({title,description}:{title:string;description?:string}) {
  return <hgroup className="workspace-heading">
    <h1>{title}</h1>
    {description && <p>{description}</p>}
  </hgroup>;
}

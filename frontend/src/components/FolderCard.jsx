import { Card, Dropdown, OverlayTrigger, Tooltip } from 'react-bootstrap'

export default function FolderCard({
  title,
  meta,
  icon = 'bi-folder-fill',
  iconColor = '#5EEAD4',
  menuVisible = true,
  onClick,
  onDelete,
}) {
  const handleKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onClick?.(event)
    }
  }

  return (
    <>
      <style>
        {`
          .modern-folder-card {
            width: 100%;
            height: 167px;
            padding: 17px;
            color: #F8FAFC !important;
            background: #0F172A !important;
            border: 1px solid #263449 !important;
            border-radius: 20px !important;
            box-shadow: 0 4px 14px rgba(2, 6, 23, 0.12);
            cursor: pointer;
            transition:
              transform 0.2s ease,
              border-color 0.2s ease,
              background-color 0.2s ease,
              box-shadow 0.2s ease;
          }

          .modern-folder-card:hover {
            transform: translateY(-3px);
            background: #162238 !important;
            border-color: #0F766E !important;
            box-shadow: 0 12px 26px rgba(2, 6, 23, 0.24);
          }

          .modern-folder-card:focus-visible {
            outline: 2px solid #F97316;
            outline-offset: 3px;
          }

          .folder-icon-box {
            width: 48px;
            height: 48px;
            flex: 0 0 48px;
            border-radius: 13px;
            background: linear-gradient(135deg, #123B3D, #17334A);
            border: 1px solid #28515A;
          }

          .folder-icon-box i {
            font-size: 19px;
          }

          .folder-card-title {
            color: #F8FAFC !important;
            font-size: 14px;
            line-height: 1.4;
            font-weight: 600;
          }

          .folder-card-meta {
            color: #A7B6C9 !important;
            font-size: 12px;
            line-height: 1.4;
          }

          .folder-menu-button {
            display: flex !important;
            align-items: center;
            justify-content: center;
            width: 29px;
            height: 29px;
            padding: 0 !important;
            color: #A7B6C9 !important;
            background: transparent !important;
            border: 0 !important;
            border-radius: 8px !important;
            box-shadow: none !important;
            text-decoration: none !important;
          }

          .folder-menu-button::after {
            display: none !important;
          }

          .folder-menu-button:hover,
          .folder-menu-button:focus {
            color: #FFFFFF !important;
            background: #263B50 !important;
          }

          .folder-menu-button i {
            font-size: 17px;
          }

          .folder-card-dropdown {
            min-width: 155px;
            padding: 6px !important;
            background: #172338 !important;
            border: 1px solid #31445B !important;
            border-radius: 11px !important;
            box-shadow: 0 12px 30px rgba(2, 6, 23, 0.4) !important;
          }

          .folder-card-dropdown .dropdown-item {
            padding: 8px 10px;
            color: #E2E8F0 !important;
            font-size: 13px;
            border-radius: 7px;
          }

          .folder-card-dropdown .dropdown-item:hover,
          .folder-card-dropdown .dropdown-item:focus {
            color: #FFFFFF !important;
            background: #23434A !important;
          }

          .folder-card-dropdown .dropdown-divider {
            border-color: #31445B !important;
          }

          .folder-card-dropdown .folder-delete-item {
            color: #FDA4AF !important;
          }

          .folder-card-dropdown .folder-delete-item:hover,
          .folder-card-dropdown .folder-delete-item:focus {
            color: #FECDD3 !important;
            background: rgba(244, 63, 94, 0.12) !important;
          }

          @media (max-width: 576px) {
            .modern-folder-card {
              height: 158px;
              padding: 14px;
            }

            .folder-icon-box {
              width: 44px;
              height: 44px;
              flex-basis: 44px;
            }
          }

          @media (prefers-reduced-motion: reduce) {
            .modern-folder-card {
              transition: none;
            }

            .modern-folder-card:hover {
              transform: none;
            }
          }
        `}
      </style>

      <Card
        as="div"
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={handleKeyDown}
        className="modern-folder-card border-0 text-start"
      >
        <Card.Body
          className="p-0 d-flex flex-column justify-content-between h-100"
          style={{ minWidth: 0 }}
        >
          <div className="d-flex align-items-center justify-content-between">
            <div className="folder-icon-box d-flex align-items-center justify-content-center">
              <i
                className={`bi ${icon}`}
                aria-hidden="true"
                style={{ color: iconColor }}
              />
            </div>

            <div onClick={(event) => event.stopPropagation()}>
              <Dropdown align="end">
                <Dropdown.Toggle
                  as="button"
                  aria-label={`${title} menu`}
                  tabIndex={menuVisible ? 0 : -1}
                  aria-hidden={!menuVisible}
                  className="folder-menu-button"
                  style={{
                    opacity: menuVisible ? 1 : 0,
                    visibility: menuVisible ? 'visible' : 'hidden',
                    pointerEvents: menuVisible ? 'auto' : 'none',
                  }}
                >
                  <i className="bi bi-three-dots-vertical" aria-hidden="true" />
                </Dropdown.Toggle>

                <Dropdown.Menu className="folder-card-dropdown">
                  <Dropdown.Item onClick={(event) => {
                    event.stopPropagation()
                    onClick?.(event)
                  }}>
                    <i className="bi bi-folder2-open me-2" aria-hidden="true" />
                    Open
                  </Dropdown.Item>
                  <Dropdown.Item>
                    <i className="bi bi-pencil me-2" aria-hidden="true" />
                    Rename
                  </Dropdown.Item>
                  <Dropdown.Item>
                    <i className="bi bi-share me-2" aria-hidden="true" />
                    Share
                  </Dropdown.Item>
                  <Dropdown.Divider />
                  <Dropdown.Item
                    className="folder-delete-item"
                    onClick={(event) => {
                      event.stopPropagation()
                      onDelete?.(event)
                    }}
                  >
                    <i className="bi bi-trash3 me-2" aria-hidden="true" />
                    Delete
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown>
            </div>
          </div>

          <div className="d-flex flex-column gap-1" style={{ minWidth: 0 }}>
            <div className="d-flex align-items-center min-w-0">
              <OverlayTrigger
                placement="top"
                overlay={
                  <Tooltip id={`tooltip-folder-${String(title).replace(/\s+/g, '-')}`}>
                    {title}
                  </Tooltip>
                }
              >
                <span
                  tabIndex={-1}
                  className="folder-card-title d-inline-block mw-100"
                  style={{
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    pointerEvents: 'auto',
                    outline: 'none',
                  }}
                >
                  {title}
                </span>
              </OverlayTrigger>
            </div>

            <div
              className="folder-card-meta"
              style={{
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {meta}
            </div>
          </div>
        </Card.Body>
      </Card>
    </>
  )
}
